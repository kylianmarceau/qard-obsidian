import type { QardCard } from '../cards/card-types';
import { validDay } from '../exams/exam-plan';
import { selectCards, type Selection } from '../review/session';
import { stableId } from '../review/saved-session';
import { isBuried, type Rating, type ReviewEvent, type ReviewState } from '../review/scheduler';

export interface PreparationGroup {
  id: string;
  name: string;
  selection: Selection;
}
/** Groups of cards practised in order, each until its level reaches the target. */
export interface Preparation {
  id: string;
  name: string;
  /** Level from 1 to 100 that finishes a group. */
  target: number;
  groups: PreparationGroup[];
  createdAt: number;
  /** Optional local day to finish by; it sets no quota and only drives the projection. */
  date?: string;
  /** When the preparation last changed, so sync can tell an edit from a stale copy. */
  updatedAt?: number;
}
/** What a card's latest rating adds to its group's level; an unrated card adds nothing. */
export const RATING_POINTS: Record<Rating, number> = { 1: 0, 2: 50, 3: 80, 4: 100 };
export const DEFAULT_TARGET = RATING_POINTS[3];

const hasMaterial = (selection: Selection) =>
  !!selection &&
  [selection.decks, selection.topics, selection.cards].every(
    (items) => Array.isArray(items) && items.every((item) => typeof item === 'string'),
  ) &&
  [selection.decks, selection.topics, selection.cards].some((items) => items.length > 0);

export function validPreparation(p: Preparation): boolean {
  return (
    !!p &&
    stableId(p.id) &&
    typeof p.name === 'string' &&
    !!p.name.trim() &&
    Number.isInteger(p.target) &&
    p.target >= 1 &&
    p.target <= 100 &&
    Number.isFinite(p.createdAt) &&
    (p.date === undefined || validDay(p.date)) &&
    (p.updatedAt === undefined || Number.isFinite(p.updatedAt)) &&
    Array.isArray(p.groups) &&
    p.groups.length > 0 &&
    new Set(p.groups.map((group) => group?.id)).size === p.groups.length &&
    p.groups.every(
      (group) =>
        !!group &&
        stableId(group.id) &&
        typeof group.name === 'string' &&
        !!group.name.trim() &&
        hasMaterial(group.selection),
    )
  );
}
export function readPreparations(raw: unknown): Preparation[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? (raw as Preparation[]) : [])
    .filter((p) => {
      if (!validPreparation(p) || seen.has(p.id)) {
        return false;
      }
      seen.add(p.id);
      return true;
    })
    .map((p) => ({
      id: p.id,
      name: p.name.trim(),
      target: p.target,
      groups: p.groups.map((group) => ({
        id: group.id,
        name: group.name.trim(),
        selection: {
          decks: [...group.selection.decks],
          topics: [...group.selection.topics],
          cards: [...group.selection.cards],
        },
      })),
      createdAt: p.createdAt,
      ...(p.date ? { date: p.date } : {}),
      ...(p.updatedAt === undefined ? {} : { updatedAt: p.updatedAt }),
    }));
}

/** The group's cards that count towards its level. */
export const groupCards = (
  group: PreparationGroup,
  cards: QardCard[],
  states: Record<string, ReviewState>,
  now = Date.now(),
) =>
  selectCards(cards, states, {
    selection: group.selection,
    mode: 'all',
    order: 'note',
    now,
    includePaused: true,
  }).filter((card) => !states[card.id]?.paused);

/**
 * Every rating that counts for the preparation, oldest first. Levels and the projection both read
 * it, so they always agree. Ratings from before the preparation, or of an answer that changed
 * since, do not count.
 */
export function countedReviews(
  { createdAt }: Pick<Preparation, 'createdAt'>,
  states: Record<string, ReviewState>,
  history: ReviewEvent[],
): Pick<ReviewEvent, 'cardId' | 'at' | 'rating'>[] {
  const counts = (state?: ReviewState) => !!state?.reviewCount && !state.needsContentCheck;
  const reviews: Pick<ReviewEvent, 'cardId' | 'at' | 'rating'>[] = history.filter(
    (event) => event.at >= createdAt && counts(states[event.cardId]),
  );
  // Imported cards may have only one of the two: a history without a last rating, or the reverse.
  const latest = new Map<string, number>();
  for (const { cardId, at } of reviews) {
    latest.set(cardId, Math.max(at, latest.get(cardId) ?? 0));
  }
  for (const [cardId, state] of Object.entries(states)) {
    const at = state.lastReviewed ?? 0;
    if (state.lastRating && counts(state) && at >= createdAt && at > (latest.get(cardId) ?? 0)) {
      reviews.push({ cardId, at, rating: state.lastRating });
    }
  }
  return reviews.sort((a, b) => a.at - b.at);
}

function groupProgress(
  preparation: Pick<Preparation, 'target'>,
  group: PreparationGroup,
  cards: QardCard[],
  states: Record<string, ReviewState>,
  ratings: Map<string, Rating>,
  now: number,
) {
  const selected = groupCards(group, cards, states, now);
  const rating = (card: QardCard) => ratings.get(card.id);
  const points = (card: QardCard) => {
    const last = rating(card);
    return last ? RATING_POINTS[last] : 0;
  };
  const total = selected.reduce((sum, card) => sum + points(card), 0);
  const weak = selected.filter((card) => points(card) < preparation.target);
  const reviewedAt = (card: QardCard) => states[card.id]?.lastReviewed ?? 0;
  const oldestFirst = (list: QardCard[]) => list.sort((a, b) => reviewedAt(a) - reviewedAt(b));
  const open = weak.filter((card) => !isBuried(states[card.id], now));
  const queue = [
    // Finish the cards already started, least recently seen first, before adding new ones.
    ...oldestFirst(open.filter(rating)),
    ...open.filter((card) => !rating(card)),
  ];
  return {
    group,
    total: selected.length,
    /** Rounded down, so a group never shows its target before reaching it. */
    level: selected.length ? Math.floor(total / selected.length) : 0,
    reached: selected.length > 0 && total >= preparation.target * selected.length,
    unrated: selected.filter((card) => !rating(card)).length,
    repeat: weak.filter(rating).length,
    /** Cards for the next round; a group with nothing left to repeat goes through all its cards again. */
    queue: weak.length
      ? queue
      : oldestFirst(selected.filter((card) => !isBuried(states[card.id], now))),
    /** Related cards that cannot return before tomorrow. */
    waiting: weak.length - open.length,
  };
}
export type GroupProgress = ReturnType<typeof groupProgress>;

export function preparationProgress(
  preparation: Preparation,
  cards: QardCard[],
  states: Record<string, ReviewState>,
  history: ReviewEvent[],
  now = Date.now(),
) {
  const ratings = new Map(
    countedReviews(preparation, states, history).map((review) => [review.cardId, review.rating]),
  );
  const groups = preparation.groups.map((group) =>
    groupProgress(preparation, group, cards, states, ratings, now),
  );
  return {
    groups,
    reached: groups.filter((group) => group.reached).length,
    /** The first group still below its target. Groups without cards never hold the others back. */
    current: groups.find((group) => group.total > 0 && !group.reached),
  };
}
/** What to study after a round: the same group until it reaches the target, then the next one. */
export function nextRound(
  preparation: Preparation,
  groupId: string,
  cards: QardCard[],
  states: Record<string, ReviewState>,
  history: ReviewEvent[],
  now = Date.now(),
) {
  const progress = preparationProgress(preparation, cards, states, history, now);
  const finished = progress.groups.find((item) => item.group.id === groupId);
  const next = finished && !finished.reached && finished.total ? finished : progress.current;
  return { finished, next: next?.queue.length ? next : undefined };
}
