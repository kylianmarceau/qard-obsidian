// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Component } from 'obsidian';
import { QardApp } from '../src/views/QardApp';
import { ReviewStore } from '../src/review/review-store';
import { CardIndex } from '../src/cards/card-index';
import { localDay } from '../src/exams/exam-plan';
import type { QardServices } from '../src/views/services';

let host: HTMLElement, root: Root, services: QardServices;
beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const index = new CardIndex();
  index.setLoading(false);
  index.update(
    'networks.md',
    '---\nqard-deck: Networks\n---\n<!-- qard-id: a -->\n> [!qard]- TCP\n> Reliable delivery\n',
  );
  const snapshot = { revision: 0, jobs: {} };
  const collection = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    list: async () => [],
    get: () => undefined,
    todayList: async () => ({ checks: [], lessons: [], cards: 0 }),
    courses: async () => [],
    listLessons: async () => [],
    pending: async () => ({ mapping: [], failed: [], proposals: [], updates: [] }),
  };
  services = {
    host,
    owner: new Component(),
    index,
    reviews: new ReviewStore(async () => {}),
    tests: collection,
    learn: collection,
    setFocus: vi.fn(),
    isActive: () => true,
    app: { workspace: { on: vi.fn(), offref: vi.fn() } },
  } as unknown as QardServices;
  await services.reviews.saveExam({
    id: 'exam',
    name: 'Networks final',
    date: localDay(),
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    dailyLimit: 30,
    selection: { decks: ['Networks'], topics: [], cards: [] },
    createdAt: Date.now(),
  });
  await act(async () => root.render(<QardApp services={services} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const selected = () => host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!;
async function key(value: string) {
  await act(async () => {
    selected().focus();
    selected().dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}
async function click(label: string) {
  await act(async () => {
    [...host.querySelectorAll('button')].find((button) => button.textContent === label)!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
it('navigates every workspace with the keyboard, preserves focus and keeps saved plans intact', async () => {
  expect(selected().textContent).toBe('Decks');
  expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual([
    'Decks',
    'Tests',
    'Learn',
    'Plans',
    'Preparation',
  ]);
  expect(host.querySelector('.qard-topbar-actions')?.textContent).not.toContain('Exam plans');
  await key('ArrowRight');
  expect(selected().textContent).toBe('Tests');
  expect(host.textContent).toContain('No tests yet.');
  expect(document.activeElement).toBe(selected());
  await key('ArrowRight');
  expect(selected().textContent).toBe('Learn');
  expect(host.textContent).toContain('No courses yet.');
  await key('ArrowRight');
  expect(selected().textContent).toBe('Plans');
  expect(host.textContent).toContain('Networks final');
  expect(document.activeElement).toBe(selected());
  await click('New exam');
  expect(host.querySelector('input[placeholder="Biology final"]')).not.toBeNull();
  await click('Cancel');
  expect(selected().textContent).toBe('Plans');
  expect(host.textContent).toContain('Networks final');
  await key('End');
  expect(selected().textContent).toBe('Preparation');
  expect(host.textContent).toContain('No preparations');
  await key('ArrowRight');
  expect(selected().textContent).toBe('Decks');
  await key('ArrowLeft');
  expect(selected().textContent).toBe('Preparation');
  await key('Home');
  expect(selected().textContent).toBe('Decks');
  expect(services.reviews.getSnapshot().exams).toHaveLength(1);
  expect(services.reviews.getSnapshot().states).toEqual({});
});

it('opens the full deck from a filtered library and returns to the same search', async () => {
  await act(async () => {
    (services.index as unknown as CardIndex).update(
      'networks.md',
      '---\nqard-deck: Networks\n---\n# TCP\n> [!qard]- What does TCP provide?\n> Reliable delivery\n# UDP\n> [!qard]- Datagrams\n> B\n',
    );
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'Reliable';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelector('.qard-deck-name small')?.textContent).toBe('1 cards · 1 topic');
  await act(async () => host.querySelector<HTMLButtonElement>('.qard-deck')!.click());
  expect(host.querySelector('.qard-deck-heading h1')?.textContent).toBe('Networks');
  expect(
    [...host.querySelectorAll('.qard-topic-heading strong')].map((el) => el.textContent),
  ).toEqual(['TCP', 'UDP']);
  expect(host.querySelector('.qard-builder')).toBeNull();
  await click('All decks');
  expect(host.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('Reliable');
  expect(host.querySelector('.qard-desk-heading h1')?.textContent).toBe('Your decks');
});
it('hides AI workspaces and buttons while AI features are off, and brings them back', async () => {
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  const setAi = async (aiEnabled: boolean) => {
    await act(async () => {
      await services.reviews.saveSettings({
        ...services.reviews.getSnapshot().settings,
        aiEnabled,
      });
    });
    await settle();
  };
  await click('Tests');
  await settle();
  expect(host.textContent).toContain('No tests yet.');
  await setAi(false);
  // An AI screen that was open falls back to the library.
  expect(selected().textContent).toBe('Decks');
  expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual([
    'Decks',
    'Plans',
    'Preparation',
  ]);
  const buttons = () => [...host.querySelectorAll('button')].map((b) => b.textContent);
  expect(buttons()).not.toContain('Practice test');
  await act(async () =>
    root.render(<QardApp services={services} request={{ serial: 1, kind: 'tests' }} />),
  );
  expect(selected().textContent).toBe('Decks');
  await setAi(true);
  expect(host.textContent).toContain('No tests yet.');
  expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual([
    'Decks',
    'Tests',
    'Learn',
    'Plans',
    'Preparation',
  ]);
});
const group = (deck: string) => ({
  id: deck,
  name: deck,
  selection: { decks: [deck], topics: [], cards: [] },
});
async function prepare(decks: string[]) {
  (services as { writer: unknown }).writer = { ensureStable: async (cards: unknown) => cards };
  services.index.update(
    'biology.md',
    '---\nqard-deck: Biology\n---\n<!-- qard-id: b -->\n> [!qard]- Cell\n> Unit of life\n\n<!-- qard-id: c -->\n> [!qard]- Gene\n> Unit of heredity\n',
  );
  await services.reviews.savePreparation({
    id: 'prep',
    name: 'Interview',
    target: 80,
    createdAt: Date.now(),
    groups: decks.map(group),
  });
}
async function study(value: string) {
  await act(async () => {
    host.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
    await services.reviews.flush().catch(() => {});
  });
}
it('moves on to the unfinished round of the next preparation group instead of starting another', async () => {
  await prepare(['Networks', 'Biology']);
  const cards = services.index.getSnapshot().cards.filter((card) => card.deck === 'Biology');
  const saved = await services.reviews.startSession(cards, 'normal', undefined, 'all', {
    preparation: { id: 'prep', group: 'Biology' },
  });
  await services.reviews.review('b', 3, Date.now(), { id: saved.id, position: 0 });
  await click('Preparation');
  await click('Practise');
  await services.reviews.saveSettings({
    ...services.reviews.getSnapshot().settings,
    scheduler: 'simple',
  });
  await study(' ');
  await study('4');
  expect(host.textContent).toContain('Networks reached its target. Biology is next.');
  await click('Resume Biology');
  expect(host.querySelector('.qard-study')!.textContent).toContain('Gene');
  expect(services.reviews.getSnapshot().sessions.map((session) => session.id)).toEqual([saved.id]);
});
it('keeps skipped cards in their preparation round, past the daily new-card limit', async () => {
  await prepare(['Biology']);
  await services.reviews.saveSettings({
    ...services.reviews.getSnapshot().settings,
    scheduler: 'simple',
    newCardsPerDay: 1,
  });
  await click('Preparation');
  await click('Practise');
  await study(' ');
  await study('4');
  await study('s');
  await click('Review skipped cards');
  expect(host.querySelector('.qard-study')!.textContent).toContain('Gene');
  await study(' ');
  await study('4');
  expect(host.textContent).toContain('Biology reached its target.');
  await click('Done');
  expect(selected().textContent).toBe('Preparation');
});
