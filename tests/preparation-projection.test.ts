import { expect, it } from 'vitest';
import { parseCards } from '../src/cards/parser';
import type { Preparation } from '../src/preparation/preparation';
import { projectPreparation } from '../src/preparation/projection';
import type { Rating, ReviewEvent, ReviewState } from '../src/review/scheduler';

const at = (day: number, hour = 12) => new Date(2026, 9, day, hour).getTime();
const cards = Array.from(
  { length: 10 },
  (_, i) =>
    parseCards(
      `---\nqard-deck: ${i < 5 ? 'Cells' : 'Plants'}\n---\n<!-- qard-id: id-${i} -->\n> [!qard]- Question ${i}\n> Answer`,
      `note${i}.md`,
    ).cards[0]!,
);
const group = (deck: string) => ({
  id: deck,
  name: deck,
  selection: { decks: [deck], topics: [], cards: [] },
});
const preparation: Preparation = {
  id: 'prep',
  name: 'Biology',
  target: 80,
  createdAt: at(1, 8),
  groups: [group('Cells'), group('Plants')],
};
const rate = (id: number, day: number, rating: Rating = 3): ReviewEvent => ({
  cardId: `id-${id}`,
  at: at(day),
  rating,
  scheduled: true,
});
const state = (e: ReviewEvent): ReviewState => ({
  cardId: e.cardId,
  interval: 1,
  ease: 2.5,
  lapses: 0,
  reviewCount: 1,
  lastReviewed: e.at,
  lastRating: e.rating,
});
const project = (
  history: ReviewEvent[],
  today: number,
  more: Partial<Preparation> = {},
  states: Record<string, ReviewState> = {},
) => {
  // Every rated card has a state, as in saved progress; its own tests may change it.
  const rated = Object.fromEntries(history.map((e) => [e.cardId, state(e)]));
  return projectPreparation(
    { ...preparation, ...more },
    cards,
    { ...rated, ...states },
    history,
    at(today, 20),
  );
};

it('replays ratings by day and projects the recent pace to the target date', () => {
  const p = project([rate(0, 1), rate(1, 2), rate(2, 2)], 2, { date: '2026-10-05' });
  expect(p.days.map((d) => [d.day, Math.round(d.value * 100)])).toEqual([
    ['2026-10-01', 10],
    ['2026-10-02', 30],
  ]);
  expect(p.pace).toBeCloseTo(0.15);
  expect(p.projected).toBeCloseTo(0.75);
  expect(p.needed).toBeCloseTo(0.7 / 3);
  expect(p.finish).toBe('2026-10-07');
});
it('leaves today open until something is rated, so the pace does not drop each morning', () => {
  const studied = project([rate(0, 1), rate(1, 2)], 2, { date: '2026-10-09' });
  const nextMorning = project([rate(0, 1), rate(1, 2)], 3, { date: '2026-10-09' });
  expect(nextMorning.pace).toBeCloseTo(studied.pace);
  expect(nextMorning.finish).toBe(studied.finish);
});
it('counts only the last seven days and stops projecting when they gained nothing', () => {
  const recent = project([rate(0, 1), rate(1, 1), rate(2, 10)], 10);
  expect(recent.pace).toBeCloseTo(0.1 / 7);
  const idle = project([rate(0, 1)], 20, { date: '2026-10-30' });
  expect(idle.pace).toBe(0);
  expect(idle.finish).toBeUndefined();
  expect(idle.projected).toBeCloseTo(0.1);
});
it('completes only when every group reaches the target, whatever the others score', () => {
  const cells = [0, 1, 2, 3, 4].map((id) => rate(id, 1, 4));
  expect(project(cells, 1).value).toBe(0.5);
  const all = project([...cells, ...[5, 6, 7, 8, 9].map((id) => rate(id, 1))], 1);
  expect(all).toMatchObject({ value: 1, finish: undefined });
});
it('ignores earlier ratings, paused cards and changed answers, and marks a passed date', () => {
  const early = { ...rate(0, 1), at: at(1, 7) };
  const p = project(
    [early, rate(1, 1), rate(2, 1)],
    1,
    { date: '2026-09-30' },
    {
      'id-1': { ...state(rate(1, 1)), paused: true },
      'id-2': { ...state(rate(2, 1)), needsContentCheck: true },
    },
  );
  expect(p).toMatchObject({ value: 0, started: false, overdue: true });
  expect(project([], 1)).toMatchObject({ value: 0, started: false, finish: undefined });
});
it('continues at the exact pace, and never continues lost progress', () => {
  // Four of ten cards on the first day leave a day and a half at the same pace.
  const p = project([rate(0, 1), rate(1, 1), rate(2, 1), rate(5, 1)], 1);
  expect(p.pace).toBeCloseTo(0.4);
  expect(p.left).toBeCloseTo(1.5);
  expect(p.finish).toBe('2026-10-03');
  expect([p.expected(1), p.expected(2)]).toEqual([expect.closeTo(0.8), 1]);
  const lost = project([rate(0, 1), rate(0, 10, 1)], 10, { date: '2026-10-20' });
  expect(lost.pace).toBeLessThan(0);
  expect([lost.value, lost.projected, lost.expected(5)]).toEqual([0, 0, 0]);
});
