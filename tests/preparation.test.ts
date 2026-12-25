import { expect, it } from 'vitest';
import { parseCards } from '../src/cards/parser';
import { topicKey } from '../src/decks/deck-index';
import {
  nextRound,
  preparationProgress,
  readPreparations,
  type Preparation,
} from '../src/preparation/preparation';
import { projectPreparation } from '../src/preparation/projection';
import { progressSnapshot, validateProgress } from '../src/review/progress-backups';
import { ReviewStore } from '../src/review/review-store';
import { readSessions } from '../src/review/saved-session';
import type { Rating, ReviewState } from '../src/review/scheduler';

const now = new Date('2026-10-05T12:00:00').getTime();
const cards = Array.from(
  { length: 6 },
  (_, i) =>
    parseCards(
      `---\nqard-deck: Biology\n---\n# ${i < 4 ? 'Cells' : 'Plants'}\n<!-- qard-id: id-${i} -->\n> [!qard]- Question ${i}\n> Answer`,
      `note${i}.md`,
    ).cards[0]!,
);
const topic = (name: string) => ({
  decks: [],
  topics: [topicKey('Biology', name)],
  cards: [],
});
const preparation: Preparation = {
  id: 'prep',
  name: 'Biology interview',
  target: 80,
  createdAt: now - 10_000,
  groups: [
    { id: 'cells', name: 'Cells', selection: topic('Cells') },
    { id: 'plants', name: 'Plants', selection: topic('Plants') },
  ],
};
const rated = (id: number, lastRating: Rating, more: Partial<ReviewState> = {}): ReviewState => ({
  cardId: `id-${id}`,
  interval: 1,
  ease: 2.5,
  lapses: 0,
  reviewCount: 1,
  lastRating,
  lastReviewed: now - 1000 + id,
  ...more,
});
const states = (...list: ReviewState[]) => Object.fromEntries(list.map((s) => [s.cardId, s]));
const cells = (saved: Record<string, ReviewState>, target = 80) =>
  preparationProgress({ ...preparation, target }, cards, saved, [], now).groups[0]!;

it('raises a group further for better ratings and lowers it for a forgotten card', () => {
  const level = (rating: Rating) => cells(states(rated(0, rating))).level;
  expect([1, 2, 3, 4].map((rating) => level(rating as Rating))).toEqual([0, 12, 20, 25]);
  expect(cells({}).level).toBe(0);
});
it('repeats every card below the target, earliest first, before new cards', () => {
  const progress = cells(states(rated(0, 4), rated(2, 2), rated(1, 1)));
  expect(progress.queue.map((card) => card.id)).toEqual(['id-1', 'id-2', 'id-3']);
  expect(progress).toMatchObject({ unrated: 1, repeat: 2, reached: false });
  // A higher target keeps Good cards in rotation too.
  expect(cells(states(rated(0, 3)), 90).queue.map((card) => card.id)).toContain('id-0');
});
it('reaches the target on the exact average, and never rounds a level up to it', () => {
  expect(cells(states(rated(0, 3), rated(1, 3), rated(2, 3), rated(3, 3)))).toMatchObject({
    level: 80,
    reached: true,
  });
  const close = cells(states(rated(0, 4), rated(1, 4), rated(2, 4), rated(3, 1)), 76);
  expect(close).toMatchObject({ level: 75, reached: false });
});
it('ignores ratings from before the preparation and answers that changed since', () => {
  const progress = cells(
    states(
      rated(0, 4, { lastReviewed: preparation.createdAt - 1 }),
      rated(1, 4, { needsContentCheck: true }),
    ),
  );
  expect(progress).toMatchObject({ level: 0, unrated: 4 });
});
it('agrees with the projection when only the history or only the state has the rating', () => {
  const saved = states(
    { ...rated(0, 3), lastRating: undefined },
    rated(1, 4),
    rated(2, 1, { reviewCount: 0 }),
  );
  const history = [
    { cardId: 'id-0', at: now - 1000, rating: 3 as const, scheduled: true },
    { cardId: 'id-2', at: now - 1000, rating: 4 as const, scheduled: true },
  ];
  const one = { ...preparation, groups: [preparation.groups[0]!] };
  expect(preparationProgress(one, cards, saved, history, now).groups[0]).toMatchObject({
    level: 45,
    unrated: 2,
  });
  expect(projectPreparation(one, cards, saved, history, now).value).toBeCloseTo(180 / 320);
});
it('leaves paused cards out of the level and holds deferred cards until tomorrow', () => {
  const progress = cells(
    states(
      rated(0, 4),
      rated(1, 4),
      rated(2, 4, { paused: true }),
      rated(3, 1, { buriedUntil: now + 1 }),
    ),
  );
  expect(progress).toMatchObject({ total: 3, waiting: 1, queue: [] });
});
it('stays on a group until it reaches the target, then moves to the next one', () => {
  const weak = states(rated(0, 3), rated(1, 1));
  expect(nextRound(preparation, 'cells', cards, weak, [], now).next?.group.id).toBe('cells');
  const strong = states(rated(0, 3), rated(1, 3), rated(2, 3), rated(3, 4));
  expect(nextRound(preparation, 'cells', cards, strong, [], now).next?.group.id).toBe('plants');
  const all = { ...strong, ...states(rated(4, 4), rated(5, 4)) };
  expect(nextRound(preparation, 'plants', cards, all, [], now).next).toBeUndefined();
  expect(preparationProgress(preparation, cards, all, [], now).reached).toBe(2);
  // A finished group can still be practised again.
  expect(preparationProgress(preparation, cards, all, [], now).groups[1]!.queue).toHaveLength(2);
});
it('goes through every card of a finished group, least recently seen first', () => {
  const done = states(
    rated(3, 4),
    rated(1, 3),
    rated(0, 4),
    rated(2, 3, { lastReviewed: now - 5000 }),
  );
  expect(cells(done).queue.map((card) => card.id)).toEqual(['id-2', 'id-0', 'id-1', 'id-3']);
});
it('skips a group without cards when choosing the current one', () => {
  const empty = { id: 'empty', name: 'Empty', selection: topic('Missing') };
  const progress = preparationProgress(
    { ...preparation, groups: [empty, ...preparation.groups] },
    cards,
    {},
    [],
    now,
  );
  expect(progress.current?.group.id).toBe('cells');
});

it('saves, edits in place and reloads preparations, and rejects invalid ones', async () => {
  let persisted: unknown;
  const store = new ReviewStore(async (data) => {
    persisted = JSON.parse(JSON.stringify(data));
  });
  await store.savePreparation(preparation);
  await store.savePreparation({ ...preparation, id: 'other' });
  await store.savePreparation({ ...preparation, target: 90 });
  const restored = new ReviewStore(async () => {});
  restored.load(persisted);
  expect(restored.getSnapshot().preparations.map((p) => [p.id, p.target])).toEqual([
    ['prep', 90],
    ['other', 80],
  ]);
  await expect(store.savePreparation({ ...preparation, date: '2026-02-30' })).rejects.toThrow();
  await expect(store.savePreparation({ ...preparation, target: 0 })).rejects.toThrow('target');
  await expect(store.savePreparation({ ...preparation, groups: [] })).rejects.toThrow('group');
  expect(readPreparations([null, { id: 'x' }, preparation, preparation])).toEqual([preparation]);
});
it('studies a round past the daily new-card limit, repeats lapses and remembers its group', async () => {
  const store = new ReviewStore(async () => {});
  await store.saveSettings({ ...store.getSnapshot().settings, newCardsPerDay: 1 });
  const session = await store.startSession(cards.slice(0, 4), 'normal', undefined, 'all', {
    extraNew: true,
    preparation: { id: 'prep', group: 'cells' },
  });
  expect(session.cardIds).toHaveLength(4);
  await store.review('id-0', 1, Date.now(), { id: session.id, position: 0 });
  const [saved] = readSessions(JSON.parse(JSON.stringify(store.getSnapshot().sessions)));
  expect(saved!.learning?.map((entry) => entry.cardId)).toEqual(['id-0']);
  expect(saved!.preparation).toEqual({ id: 'prep', group: 'cells' });
});
it('follows renamed and moved topics', async () => {
  const store = new ReviewStore(async () => {});
  await store.savePreparation(preparation);
  await store.moveTopics({ deck: 'Biology', topics: ['Cells'], to: 'Biology::Basics' });
  await store.renameGroup({ deck: 'Biology', topic: 'Plants', to: 'Flora' });
  expect(store.getSnapshot().preparations[0]!.groups.map((g) => g.selection.topics)).toEqual([
    [topicKey('Biology::Basics', 'Cells')],
    [topicKey('Biology', 'Flora')],
  ]);
});
it('restores preparations from a backup, and keeps current ones when the backup predates them', async () => {
  const store = new ReviewStore(async () => {});
  await store.savePreparation(preparation);
  const backup = progressSnapshot(store.getSnapshot());
  await store.deletePreparation('prep');
  await store.restoreProgress(backup);
  expect(store.getSnapshot().preparations).toMatchObject([preparation]);
  const { preparations: _, ...older } = backup;
  await store.restoreProgress(older);
  expect(store.getSnapshot().preparations).toMatchObject([preparation]);
  expect(() => validateProgress({ ...backup, preparations: [{ id: 'bad' }] })).toThrow('invalid');
});
