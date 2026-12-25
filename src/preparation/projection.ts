import type { QardCard } from '../cards/card-types';
import { dayDistance } from '../exams/exam-calendar';
import { localDay } from '../exams/exam-plan';
import type { Rating, ReviewEvent, ReviewState } from '../review/scheduler';
import { countedReviews, groupCards, RATING_POINTS, type Preparation } from './preparation';

/** Days of study that set the pace. */
export const PACE_DAYS = 7;
/** A finish further away than this is too uncertain to name. */
const MAX_DAYS = 365;

export const addDays = (day: string, amount: number): string => {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return localDay(date);
};

/**
 * How far every group has come towards the target, day by day, and where the recent pace leads.
 * Progress runs from 0 to 1, and is 1 exactly when every group has reached the target: points above
 * the target in one group never make up for another.
 */
export function projectPreparation(
  preparation: Preparation,
  cards: QardCard[],
  states: Record<string, ReviewState>,
  history: ReviewEvent[],
  now = Date.now(),
) {
  const groups = preparation.groups
    .map((group) => groupCards(group, cards, states, now).map((card) => card.id))
    .filter((ids) => ids.length);
  const full = preparation.target * groups.reduce((sum, ids) => sum + ids.length, 0);
  const members = new Set(groups.flat());
  const events = countedReviews(preparation, states, history).filter((e) => members.has(e.cardId));
  const today = localDay(now),
    first = localDay(preparation.createdAt);
  const byDay = new Map<string, typeof events>();
  for (const event of events) {
    const day = localDay(event.at);
    byDay.set(day, [...(byDay.get(day) ?? []), event]);
  }
  const ratings = new Map<string, Rating>();
  const points = (id: string) => {
    const rating = ratings.get(id);
    return rating ? RATING_POINTS[rating] : 0;
  };
  const progress = () =>
    full
      ? groups.reduce(
          (sum, ids) =>
            sum +
            Math.min(
              ids.reduce((total, id) => total + points(id), 0),
              preparation.target * ids.length,
            ),
          0,
        ) / full
      : 0;
  /** Progress at the end of each day. A day not studied yet is still open, so it is left out. */
  const days: { day: string; value: number }[] = [];
  for (let i = 0; i <= Math.max(0, dayDistance(first, today)); i++) {
    const day = addDays(first, i),
      rated = byDay.get(day);
    if (day === today && !rated && days.length) {
      break;
    }
    rated?.forEach((event) => ratings.set(event.cardId, event.rating));
    days.push({ day, value: rated || !days.length ? progress() : days[days.length - 1]!.value });
  }
  const { day: last, value } = days[days.length - 1]!;
  const window = Math.min(PACE_DAYS, days.length);
  const pace = (value - (days[days.length - 1 - window]?.value ?? 0)) / window;
  const left = pace > 0 ? (1 - value) / pace : Infinity,
    wholeDays = Math.ceil(left - 1e-9);
  /** Expected progress a number of days after the last counted one. Lost progress is not continued. */
  const expected = (after: number) => Math.min(1, value + Math.max(0, pace) * after);
  const { date } = preparation;
  const daysLeft = date ? Math.max(0, dayDistance(last, date)) : undefined;
  return {
    days,
    value,
    /** Progress gained per day; zero or less when recent ratings gained nothing. */
    pace,
    started: events.length > 0,
    finish: value < 1 && wholeDays <= MAX_DAYS ? addDays(last, wholeDays) : undefined,
    /** Days until the pace reaches the target, with the fraction that `finish` rounds up. */
    left,
    expected,
    /** Expected progress on the target date. */
    projected: daysLeft === undefined ? undefined : expected(daysLeft),
    /** Daily gain that would finish on the target date. */
    needed: daysLeft ? (1 - value) / daysLeft : undefined,
    overdue: !!date && date < today,
  };
}
export type Projection = ReturnType<typeof projectPreparation>;
