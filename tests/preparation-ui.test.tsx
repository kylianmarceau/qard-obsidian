// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PreparationView } from '../src/components/preparation/PreparationView';
import { PreparationRound } from '../src/components/preparation/PreparationRound';
import { CardIndex } from '../src/cards/card-index';
import { localDay } from '../src/exams/exam-plan';
import { addDays } from '../src/preparation/projection';
import { ReviewStore } from '../src/review/review-store';
import type { QardServices } from '../src/views/services';

let host: HTMLElement, root: Root, services: QardServices;
const practise = vi.fn(async () => {});
beforeEach(() => {
  practise.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const index = new CardIndex();
  index.setLoading(false);
  index.update('cells.md', '<!-- qard-id: a -->\n> [!qard]- Cells\n> Answer\n');
  index.update('plants.md', '<!-- qard-id: b -->\n> [!qard]- Plants\n> Answer\n');
  services = { index, reviews: new ReviewStore(async () => {}) } as unknown as QardServices;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const button = (name: string) =>
  [...host.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === name || b.textContent === name,
  )!;
async function click(name: string) {
  await act(async () => {
    button(name).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function field(selector: string, value: string) {
  await act(async () => {
    const input = host.querySelector(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const include = (deck: string) =>
  act(async () =>
    (host.querySelector(`input[aria-label="Include ${deck}"]`) as HTMLInputElement).click(),
  );
async function create() {
  await act(async () =>
    root.render(
      <PreparationView services={services} practise={practise} decks={vi.fn()} plans={vi.fn()} />,
    ),
  );
  await click('New preparation');
  await click('Save preparation');
  expect(host.textContent).toContain('Enter a preparation name.');
  await field('input[placeholder="Biology interview"]', 'Interview');
  await field('input[aria-label="Name of group 1"]', 'Cells');
  await click('Save preparation');
  expect(host.textContent).toContain('Choose at least one deck or topic for Cells.');
  await include('cells');
  await click('Add group');
  await field('input[aria-label="Name of group 2"]', 'Plants');
  await include('plants');
  await click('Save preparation');
  return services.reviews.getSnapshot().preparations[0]!;
}

it('creates ordered groups, then practises, resumes, reorders and deletes', async () => {
  const saved = await create();
  expect(saved.groups.map((g) => [g.name, g.selection.decks])).toEqual([
    ['Cells', ['cells']],
    ['Plants', ['plants']],
  ]);
  expect(host.textContent).toContain('0 of 2 groups at 80%');
  expect(host.querySelector('[aria-current="step"]')!.textContent).toContain('Cells');
  // Only the first unfinished group shows until the list is expanded.
  const listed = () =>
    [...host.querySelectorAll('.qard-preparation li strong')].map((item) => item.textContent);
  expect(listed()).toEqual(['Cells']);
  await click('Show all 2 groups');
  expect(listed()).toEqual(['Cells', 'Plants']);
  await click('Show current group only');
  await click('Practise Cells');
  expect(practise).toHaveBeenCalledWith(saved, saved.groups[0]!.id);
  await act(async () => {
    await services.reviews.review('a', 3);
  });
  expect(host.textContent).toContain('1 of 2 groups at 80%');
  expect(listed()).toEqual(['Plants']);
  expect(host.querySelector('[aria-current="step"]')!.textContent).toContain('Plants');
  await act(async () => {
    await services.reviews.startSession(
      services.index.getSnapshot().cards.filter((card) => card.id === 'b'),
      'normal',
      undefined,
      'all',
      { extraNew: true, preparation: { id: saved.id, group: saved.groups[1]!.id } },
    );
  });
  await click('Resume Plants');
  expect(practise).toHaveBeenLastCalledWith(saved, saved.groups[1]!.id);
  await click('Edit');
  await click('Move Plants up');
  await click('Save preparation');
  const edited = services.reviews.getSnapshot().preparations[0]!;
  expect(edited.groups.map((g) => g.name)).toEqual(['Plants', 'Cells']);
  expect(edited.createdAt).toBe(saved.createdAt);
  await click('Delete');
  await click('Delete preparation');
  expect(services.reviews.getSnapshot().preparations).toEqual([]);
  expect(services.reviews.getSnapshot().sessions).toHaveLength(1);
});
it('offers the same group until it reaches the target, then the next one', async () => {
  const saved = await create();
  await services.reviews.review('a', 2);
  await act(async () =>
    root.render(
      <PreparationRound
        services={services}
        session={{ id: saved.id, group: saved.groups[0]!.id }}
        busy={false}
        practise={practise}
      />,
    ),
  );
  expect(host.textContent).toContain('50% · target 80%');
  await click('Practise again');
  expect(practise).toHaveBeenLastCalledWith(saved, saved.groups[0]!.id);
  await act(async () => {
    await services.reviews.review('a', 4);
  });
  expect(host.textContent).toContain('Cells reached its target. Plants is next.');
  await click('Start Plants');
  expect(practise).toHaveBeenLastCalledWith(saved, saved.groups[1]!.id);
});

it('sets a target date and projects progress from the recent pace', async () => {
  const saved = await create();
  expect(host.textContent).toContain('Rate some cards to see your projected progress.');
  await click('Edit');
  await field('input[type="date"]', '2020-01-01');
  await click('Save preparation');
  expect(host.textContent).toContain('Choose a target date today or later');
  const date = addDays(localDay(), 3);
  await field('input[type="date"]', date);
  await click('Save preparation');
  expect(services.reviews.getSnapshot().preparations[0]).toMatchObject({ id: saved.id, date });
  await act(async () => {
    await services.reviews.review('a', 3);
  });
  // One of two groups on the first day: the other one finishes tomorrow.
  const projection = host.querySelector('.qard-projection')!;
  expect(projection.textContent).toContain('50%of the way to the target');
  expect(projection.textContent).toContain('3 daysuntil');
  expect(projection.textContent).toContain('On track');
  expect(projection.textContent).toContain('2 days early');
  const plot = projection.querySelector('.qard-projection-plot') as HTMLElement;
  plot.getBoundingClientRect = () => ({ left: 0, width: 400 }) as DOMRect;
  const hover = (type: string, clientX = 0) =>
    act(async () => {
      plot.dispatchEvent(new MouseEvent(type, { clientX, bubbles: true }));
    });
  const tip = () => projection.querySelector('.qard-projection-tip')?.textContent;
  // Four days share the width: today, then three projected ones.
  await hover('mousemove', 90);
  expect(tip()).toMatch(/^50%/);
  expect(tip()).not.toContain('projected');
  await hover('mousemove', 210);
  expect(tip()).toMatch(/^100%.*projected$/);
  await hover('mouseleave');
  expect(tip()).toBeUndefined();
});
