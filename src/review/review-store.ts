import { readExams, validExam, type ExamPlan } from '../exams/exam-plan';
import { readPreparations, validPreparation, type Preparation } from '../preparation/preparation';
import {
  readSessions,
  resolveSession,
  stableId,
  hasRemainingSession,
  matchesSessionStep,
  deferSiblings,
  type PreparationRef,
  type SavedSession,
  type SessionStep,
} from './saved-session';
import type { QardCard } from '../cards/card-types';
import type { Selection, SessionStyle, StudyMode } from './session';
import { newAllowance, paceCards, type PacingOptions } from './pacing';
import { deckRetention } from '../decks/deck-options';
import { renamedDeck, topicKey } from '../decks/deck-index';
import { addStudy, type StudyLog } from '../time/study-time';
import { validateProgress } from './progress-backups';
import { learningReview, pendingLearning } from './learning-queue';
import { initializeFsrs, migrateFsrs, recomputeMemory, reviewWithFsrs } from './fsrs-scheduler';
import {
  MAX_TOMBSTONES,
  mergeProgress,
  type DeviceTotals,
  recordChanges,
  sameValue,
  savedProgress,
} from './merge-progress';
import { DEFAULT_SETTINGS, readSettings, type QardSettings } from '../settings/settings';
import { scheduler, isBuried, type Rating, type ReviewEvent, type ReviewState } from './scheduler';
import { addToLog, type UsageLog } from '../agents/usage-report';
import type { Usage } from '../agents/usage';
import {
  emptyStatistics,
  readStatistics,
  recordReview,
  undoReviewStatistics,
  type StudyStatistics,
  type RatingCounts,
} from './statistics';
export interface ReviewUndo {
  id: string;
  cardId: string;
}
interface ReviewCheckpoint extends ReviewUndo {
  event: ReviewEvent;
  historyLength: number;
  before?: ReviewState;
  after: ReviewState;
  sessionBefore?: SavedSession;
  sessionAfter?: SavedSession;
  settings: QardSettings;
  siblings: { id: string; before?: ReviewState; after: ReviewState }[];
}
/** A card made for a mastery objective; lapses count Again ratings since the objective was last marked. */
export interface CardLink {
  mastery: string;
  objective: string;
  lapses: number;
}
export interface PluginData {
  version: 1;
  settings: QardSettings;
  states: Record<string, ReviewState>;
  history: ReviewEvent[];
  links: Record<string, CardLink>;
  timings: Record<string, number[]>;
  usage: UsageLog;
  study: StudyLog;
  statistics: StudyStatistics;
  sessions: SavedSession[];
  exams: ExamPlan[];
  preparations: Preparation[];
  /** Undone ratings, finished sessions and deleted plans, so a synced copy does not bring them back. */
  removed: string[];
  /** When settings last changed on any device. */
  settingsAt?: number;
  /** Study time and token usage by the device that counted them; `study` and `usage` are their sums. */
  totals: Record<string, DeviceTotals>;
  /** When study time or usage was last reset on any device; older counts are not merged back. */
  resets?: { study?: number; usage?: number };
}
export interface SessionStart extends PacingOptions {
  preparation?: PreparationRef;
}
/** The saved plugin data file, which another device may replace through sync. */
export interface ProgressFile {
  read(): Promise<unknown>;
  /** True when the file changed since this store last loaded, saved or acknowledged it. */
  changed(): Promise<boolean>;
  acknowledge(): Promise<void>;
}
export class ReviewStore {
  private data: PluginData = {
    version: 1,
    settings: DEFAULT_SETTINGS,
    states: Object.create(null) as Record<string, ReviewState>,
    history: [],
    links: Object.create(null) as Record<string, CardLink>,
    timings: {},
    usage: {},
    study: {},
    statistics: emptyStatistics(),
    sessions: [],
    exams: [],
    preparations: [],
    removed: [],
    totals: {},
  };
  /** The progress last loaded from or saved to the file: the reference point for merging another copy. */
  private base: PluginData = this.data;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  /** One guarded checkpoint for the current visit, never a second copy of the review log. */
  private undo?: ReviewCheckpoint;
  constructor(
    private persist: (data: PluginData) => Promise<void>,
    private file?: ProgressFile,
    /** Identifies this device's own study-time and usage totals. */
    private device: string = crypto.randomUUID(),
  ) {}
  /** Validated plugin data, as a fresh load would see it. */
  static parse(raw: unknown): PluginData {
    const store = new ReviewStore(async () => {});
    store.load(raw);
    return store.getSnapshot();
  }
  load(raw: unknown) {
    this.undo = undefined;
    if (!raw || typeof raw !== 'object') {
      return;
    }
    const value = raw as Partial<PluginData>;
    const states: Record<string, ReviewState> = Object.create(null) as Record<string, ReviewState>;
    for (const [id, state] of Object.entries(value.states || {})) {
      if (
        state &&
        typeof state === 'object' &&
        /^[A-Za-z0-9_-]+$/.test(id) &&
        Number.isSafeInteger(state.reviewCount) &&
        state.reviewCount >= 0 &&
        Number.isFinite(state.interval) &&
        state.interval >= 0 &&
        Number.isFinite(state.ease) &&
        state.ease > 0
      ) {
        const { paused, needsFixing, repairSince, buriedUntil, flagsAt, ...memory } = state;
        states[id] = {
          ...memory,
          cardId: id,
          ...(typeof flagsAt === 'number' && Number.isFinite(flagsAt) ? { flagsAt } : {}),
          ...(paused === true ? { paused: true } : {}),
          ...(needsFixing === true ? { needsFixing: true as const } : {}),
          ...(typeof repairSince === 'number' && Number.isFinite(new Date(repairSince).getTime())
            ? { repairSince }
            : {}),
          ...(typeof buriedUntil === 'number' && Number.isFinite(new Date(buriedUntil).getTime())
            ? { buriedUntil }
            : {}),
        };
      }
    }
    const history = Array.isArray(value.history)
      ? value.history.filter(
          (e) =>
            e &&
            typeof e.cardId === 'string' &&
            [1, 2, 3, 4].includes(e.rating) &&
            Number.isFinite(new Date(e.at).getTime()),
        )
      : [];
    const links: Record<string, CardLink> = Object.create(null) as Record<string, CardLink>;
    for (const [id, link] of Object.entries(value.links || {})) {
      if (
        /^[A-Za-z0-9_-]+$/.test(id) &&
        link &&
        typeof link.mastery === 'string' &&
        typeof link.objective === 'string'
      ) {
        links[id] = {
          mastery: link.mastery,
          objective: link.objective,
          lapses: Number.isFinite(link.lapses) ? link.lapses : 0,
        };
      }
    }
    const timings: Record<string, number[]> = {};
    for (const [k, list] of Object.entries(value.timings || {})) {
      if (Array.isArray(list)) {
        timings[k] = list.filter((n) => Number.isFinite(n) && n > 0).slice(-9);
      }
    }
    const usage: UsageLog = {};
    for (const [day, entries] of Object.entries(value.usage || {})) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && entries && typeof entries === 'object') {
        usage[day] = entries;
      }
    }
    const settings = readSettings(value.settings);
    // An existing vault opts in; a vault without saved plugin data starts with FSRS.
    if (!value.settings?.scheduler) {
      settings.scheduler = 'simple';
    }
    if (!settings.scheduling || !settings.burySiblings) {
      for (const id of Object.keys(states)) {
        const { buriedUntil: _buried, ...memory } = states[id]!;
        states[id] = memory;
      }
    }
    const scheduledStates =
      settings.scheduler === 'fsrs'
        ? migrateFsrs(states, history, settings.desiredRetention, settings.fsrsParameters)
        : states;
    const study: StudyLog = {};
    for (const [day, entries] of Object.entries(value.study || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !entries || typeof entries !== 'object') {
        continue;
      }
      const valid = Object.entries(entries).filter(
        ([k, s]) => typeof k === 'string' && Number.isFinite(s) && s > 0,
      );
      if (valid.length) {
        study[day] = Object.fromEntries(valid);
      }
    }
    this.data = {
      version: 1,
      settings,
      states: scheduledStates,
      history,
      links,
      timings,
      usage,
      study,
      statistics: readStatistics(value.statistics, history),
      sessions: readSessions(value.sessions).flatMap((session) => {
        if (!session.repeatLearning) {
          return [session];
        }
        // Remove Hard/Good repeats saved by older versions without changing review memory.
        const next = { ...session, learning: pendingLearning(session, scheduledStates) };
        return hasRemainingSession(next) ? [next] : [];
      }),
      exams: readExams(value.exams),
      preparations: readPreparations(value.preparations),
      removed: Array.isArray(value.removed)
        ? value.removed
            .filter((k): k is string => typeof k === 'string' && k.length <= 300)
            .slice(-MAX_TOMBSTONES)
        : [],
      ...(typeof value.settingsAt === 'number' && Number.isFinite(value.settingsAt)
        ? { settingsAt: value.settingsAt }
        : {}),
      totals: readTotals(value.totals, study, usage),
      ...readResets(value.resets),
    };
    this.base = this.data;
  }
  getSnapshot = () => this.data;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private change<T = void>(
    transform: (data: PluginData) => PluginData,
    committed?: (before: PluginData, after: PluginData) => T,
  ): Promise<T> {
    const operation = this.queue
      .catch(() => {})
      .then(async () => {
        // Another device may have saved since; build on both copies so neither overwrites the other.
        const before = await this.reconcile();
        const next = recordChanges(before, transform(before), Date.now(), this.device);
        await this.persist(next); // A failed write must never advance the session's state.
        this.data = next;
        this.base = next;
        const result = committed?.(before, next);
        this.listeners.forEach((listener) => listener());
        return result as T;
      });
    this.queue = operation;
    return operation;
  }
  /** Current progress, merged with the saved file when another device changed it. */
  private async reconcile(): Promise<PluginData> {
    if (!this.file || !(await this.file.changed())) {
      return this.data;
    }
    const raw = await this.file.read();
    return savedProgress(raw)
      ? ReviewStore.parse(mergeProgress(this.base, this.data, ReviewStore.parse(raw)))
      : this.data;
  }
  /**
   * Called when sync replaces the saved file. Merges it and writes back only when this device has
   * progress the other copy lacks, so two devices never keep rewriting each other's files.
   */
  syncExternal(): Promise<boolean> {
    const operation = this.queue
      .catch(() => {})
      .then(async () => {
        const raw = this.file ? await this.file.read() : undefined;
        if (!savedProgress(raw)) {
          return false;
        }
        const remote = ReviewStore.parse(raw);
        const merged = ReviewStore.parse(mergeProgress(this.base, this.data, remote));
        if (sameValue(merged, remote)) {
          await this.file!.acknowledge();
        } else {
          await this.persist(merged);
        }
        if (sameValue(merged, this.data)) {
          // Nothing new arrived (often our own save echoed back); keep identities so undo stays available.
          this.base = this.data;
          return false;
        }
        this.data = merged;
        this.base = merged;
        this.listeners.forEach((listener) => listener());
        return true;
      });
    this.queue = operation;
    return operation;
  }
  saveSettings(settings: QardSettings) {
    return this.change((data) => {
      const next = readSettings(settings);
      let states = data.states;
      if (next.scheduler !== data.settings.scheduler) {
        states =
          next.scheduler === 'fsrs'
            ? migrateFsrs(states, data.history, next.desiredRetention, next.fsrsParameters)
            : Object.assign(
                Object.create(null) as Record<string, ReviewState>,
                Object.fromEntries(
                  Object.entries(states).map(([id, state]) => {
                    const { fsrs: _memory, ...simple } = state;
                    return [id, simple];
                  }),
                ),
              );
      }
      if (
        next.scheduler === 'fsrs' &&
        data.settings.scheduler === 'fsrs' &&
        !sameValue(next.fsrsParameters, data.settings.fsrsParameters)
      ) {
        states = recomputeMemory(states, data.history, next.desiredRetention, next.fsrsParameters);
      }
      if (!next.scheduling || !next.burySiblings) {
        states = Object.assign(
          Object.create(null) as Record<string, ReviewState>,
          Object.fromEntries(
            Object.entries(states).map(([id, state]) => {
              const { buriedUntil: _buried, ...memory } = state;
              return [id, memory];
            }),
          ),
        );
      }
      const sessions =
        !next.scheduling || next.scheduler !== 'fsrs'
          ? data.sessions.flatMap((session) => {
              if (!session.repeatLearning) {
                return [session];
              }
              const { repeatLearning: _repeat, learning: _learning, ...singlePass } = session;
              return hasRemainingSession(singlePass) ? [singlePass] : [];
            })
          : data.sessions;
      return { ...data, settings: next, states, sessions };
    });
  }
  /** Restore study metadata only; current preferences, connections and usage stay in place. */
  restoreProgress(raw: unknown, expected?: PluginData) {
    return this.change(
      (data) => {
        if (expected && data !== expected) {
          throw new Error(
            'Progress changed while preparing the restore. Preview the backup again.',
          );
        }
        const progress = validateProgress(raw);
        const restored = new ReviewStore(async () => {});
        restored.load({
          ...progress,
          study: progress.study ?? data.study,
          settings: data.settings,
        });
        const parsed = restored.getSnapshot();
        return {
          ...data,
          states: parsed.states,
          history: parsed.history,
          statistics: parsed.statistics,
          study: parsed.study,
          links: parsed.links,
          sessions: parsed.sessions,
          exams: parsed.exams,
          // Just past any deletion made until now, so a synced tombstone does not remove them again.
          preparations: progress.preparations
            ? parsed.preparations.map((p) => ({ ...p, updatedAt: Date.now() + 1 }))
            : data.preparations,
        };
      },
      () => {
        this.undo = undefined;
      },
    );
  }
  review(
    cardId: string,
    rating: Rating,
    now = Date.now(),
    step?: SessionStep,
    siblings: string[] = [],
    /** The card's deck, for per-deck target retention and daily new-card limits. */
    deck?: string,
  ) {
    if (!/^[A-Za-z0-9_-]+$/.test(cardId)) {
      return Promise.reject(new Error('A stable card ID is required before reviewing.'));
    }
    if (siblings.some((id) => !stableId(id) || id === cardId)) {
      return Promise.reject(new Error('Invalid sibling IDs.'));
    }
    if (![1, 2, 3, 4].includes(rating) || !Number.isFinite(new Date(now).getTime())) {
      return Promise.reject(new Error('A valid rating and review date are required.'));
    }
    return this.change(
      (data) => {
        if (data.states[cardId]?.paused) {
          throw new Error('This card is paused. Resume it before reviewing.');
        }
        if (data.settings.scheduling && isBuried(data.states[cardId], now)) {
          throw new Error(
            'This related card is deferred until tomorrow. Use cram to study it today.',
          );
        }
        const previous = data.states[cardId];
        const activeSession = step ? data.sessions.find((s) => s.id === step.id) : undefined;
        if (
          !previous?.reviewCount &&
          activeSession &&
          !activeSession.examId &&
          !activeSession.extraNew &&
          newAllowance(data, now, deck) === 0
        ) {
          throw new Error(
            'Your daily new-card allowance is complete. Skip this card or start a session with extra new cards.',
          );
        }
        if (step?.learningDue !== undefined && previous?.due !== step.learningDue) {
          throw new Error(
            'This learning card changed in another view. Return to Qard and resume it.',
          );
        }
        const scheduled = data.settings.scheduling;
        const target = deckRetention(data.settings, deck).value;
        const computed =
          data.settings.scheduler === 'fsrs'
            ? reviewWithFsrs(cardId, previous, rating, now, target, data.settings.fsrsParameters)
            : scheduler.reviewCard(cardId, previous, rating, now);
        const metadata = {
          ...(previous?.flagsAt !== undefined ? { flagsAt: previous.flagsAt } : {}),
          ...(previous?.needsFixing ? { needsFixing: true as const } : {}),
          ...(previous?.repairSince !== undefined ? { repairSince: previous.repairSince } : {}),
        };
        const state = scheduled
          ? { ...computed, ...metadata }
          : {
              ...computed,
              ...metadata,
              due: previous?.due,
              interval: previous?.interval ?? 0,
              ease: previous?.ease ?? 2.5,
            };
        const states = Object.assign(
          Object.create(null) as Record<string, ReviewState>,
          data.states,
          { [cardId]: state },
        );
        if (scheduled && data.settings.burySiblings && siblings.length) {
          const tomorrow = new Date(now);
          tomorrow.setHours(24, 0, 0, 0);
          for (const id of new Set(siblings)) {
            const old = states[id] ?? {
              cardId: id,
              interval: 0,
              ease: 2.5,
              reviewCount: 0,
              lapses: 0,
            };
            states[id] = { ...old, buriedUntil: tomorrow.getTime() };
          }
        }
        const sessions = step
          ? this.advanceSession(
              data.sessions,
              step,
              cardId,
              rating,
              now,
              scheduled ? state : undefined,
              states,
            )
          : data.sessions;
        const event: ReviewEvent = {
          introduced: !previous?.reviewCount,
          cardId,
          at: now,
          rating,
          scheduled,
          scheduler: data.settings.scheduler,
          ...(data.settings.scheduler === 'fsrs' ? { desiredRetention: target } : {}),
          ...(deck ? { deck } : {}),
        };
        // Keep timestamped ratings for memory reconstruction and future personalization.
        return {
          ...data,
          sessions,
          states,
          history: [...data.history, event],
          statistics: recordReview(data.statistics, cardId, rating, now),
        };
      },
      (before, after) => {
        this.undo = {
          id: crypto.randomUUID(),
          cardId,
          event: after.history[after.history.length - 1]!,
          historyLength: after.history.length,
          before: before.states[cardId],
          after: after.states[cardId]!,
          settings: before.settings,
          siblings: [...new Set(siblings)]
            .filter((id) => before.states[id] !== after.states[id])
            .map((id) => ({ id, before: before.states[id], after: after.states[id]! })),
          ...(step
            ? {
                sessionBefore: before.sessions.find((s) => s.id === step.id),
                sessionAfter: after.sessions.find((s) => s.id === step.id),
              }
            : {}),
        };
        return { id: this.undo.id, cardId };
      },
    );
  }
  canUndoReview(candidate: ReviewUndo | undefined): boolean {
    const checkpoint = this.undo,
      data = this.data;
    return (
      !!candidate &&
      !!checkpoint &&
      candidate.id === checkpoint.id &&
      candidate.cardId === checkpoint.cardId &&
      data.history.length === checkpoint.historyLength &&
      data.history[data.history.length - 1] === checkpoint.event &&
      data.states[checkpoint.cardId] === checkpoint.after &&
      data.settings.scheduler === checkpoint.settings.scheduler &&
      data.settings.scheduling === checkpoint.settings.scheduling &&
      data.settings.desiredRetention === checkpoint.settings.desiredRetention &&
      sameValue(data.settings.fsrsParameters, checkpoint.settings.fsrsParameters) &&
      checkpoint.siblings.every((sibling) => data.states[sibling.id] === sibling.after) &&
      (!checkpoint.sessionBefore ||
        data.sessions.find((s) => s.id === checkpoint.sessionBefore!.id) ===
          checkpoint.sessionAfter)
    );
  }
  undoReview(candidate: ReviewUndo) {
    return this.change(
      (data) => {
        // The checkpoint describes this device's last save; progress merged from another device invalidates it.
        if (data !== this.data || !this.canUndoReview(candidate)) {
          if (data !== this.data) {
            void this.syncExternal().catch(() => {});
          }
          throw new Error('This review changed or a later card was reviewed. It cannot be undone.');
        }
        const checkpoint = this.undo!;
        const states = Object.assign(
          Object.create(null) as Record<string, ReviewState>,
          data.states,
        );
        if (checkpoint.before) {
          states[checkpoint.cardId] = checkpoint.before;
        } else {
          delete states[checkpoint.cardId];
        }
        for (const sibling of checkpoint.siblings) {
          if (sibling.before) {
            states[sibling.id] = sibling.before;
          } else {
            delete states[sibling.id];
          }
        }
        const sessions = checkpoint.sessionBefore
          ? [
              ...data.sessions.filter((s) => s.id !== checkpoint.sessionBefore!.id),
              checkpoint.sessionBefore,
            ]
          : data.sessions;
        return {
          ...data,
          states,
          sessions,
          history: data.history.slice(0, -1),
          statistics: undoReviewStatistics(data.statistics, checkpoint.event),
        };
      },
      () => {
        this.undo = undefined;
      },
    );
  }
  setNeedsFixing(cardId: string, flagged: boolean) {
    return this.repairCard(cardId, (state) => {
      const { needsFixing: _flag, ...rest } = state;
      return { ...rest, ...(flagged ? { needsFixing: true as const } : {}) };
    });
  }
  markFixed(cardId: string, now = Date.now()) {
    if (!Number.isFinite(new Date(now).getTime())) {
      return Promise.reject(new Error('A valid repair date is required.'));
    }
    return this.repairCard(cardId, (state) => {
      const { needsFixing: _flag, ...rest } = state;
      return { ...rest, repairSince: now };
    });
  }
  private repairCard(cardId: string, update: (state: ReviewState) => ReviewState) {
    if (!stableId(cardId)) {
      return Promise.reject(new Error('A stable card ID is required.'));
    }
    return this.change((data) => ({
      ...data,
      states: Object.assign(Object.create(null) as Record<string, ReviewState>, data.states, {
        [cardId]: update(
          data.states[cardId] ?? { cardId, interval: 0, ease: 2.5, reviewCount: 0, lapses: 0 },
        ),
      }),
    }));
  }
  setPaused(cardId: string, paused: boolean) {
    if (!stableId(cardId)) {
      return Promise.reject(new Error('A stable card ID is required before pausing.'));
    }
    return this.change((data) => ({
      ...data,
      states: this.pauseState(data.states, cardId, paused),
      sessions: paused
        ? data.sessions.flatMap((session) => {
            if (!session.learning?.some((entry) => entry.cardId === cardId)) {
              return [session];
            }
            const next = {
              ...session,
              learning: session.learning.filter((entry) => entry.cardId !== cardId),
            };
            return hasRemainingSession(next) ? [next] : [];
          })
        : data.sessions,
    }));
  }
  /** One durable metadata update for a selection; no ratings or memory resets. */
  updateCards(cardIds: string[], action: 'pause' | 'resume' | 'repair') {
    const ids = new Set(cardIds);
    if (
      !ids.size ||
      ids.size > 10000 ||
      cardIds.some((id) => !stableId(id)) ||
      !['pause', 'resume', 'repair'].includes(action)
    ) {
      return Promise.reject(new Error('Choose valid card IDs and a supported action.'));
    }
    return this.change((data) => {
      const states = Object.assign(Object.create(null) as Record<string, ReviewState>, data.states);
      for (const id of ids) {
        const previous = states[id] ?? {
          cardId: id,
          interval: 0,
          ease: 2.5,
          reviewCount: 0,
          lapses: 0,
        };
        if (action === 'repair') {
          states[id] = { ...previous, needsFixing: true };
        } else {
          const { paused: _paused, ...memory } = previous;
          states[id] = { ...memory, ...(action === 'pause' ? { paused: true } : {}) };
        }
      }
      const sessions =
        action === 'pause'
          ? data.sessions.flatMap((session) => {
              if (!session.learning?.some((entry) => ids.has(entry.cardId))) {
                return [session];
              }
              const next = {
                ...session,
                learning: session.learning.filter((entry) => !ids.has(entry.cardId)),
              };
              return hasRemainingSession(next) ? [next] : [];
            })
          : data.sessions;
      return { ...data, states, sessions };
    });
  }
  private pauseState(states: Record<string, ReviewState>, cardId: string, paused: boolean) {
    const previous = states[cardId] ?? {
      cardId,
      interval: 0,
      ease: 2.5,
      reviewCount: 0,
      lapses: 0,
    };
    const { paused: _paused, ...memory } = previous;
    return Object.assign(Object.create(null) as Record<string, ReviewState>, states, {
      [cardId]: { ...memory, ...(paused ? { paused: true } : {}) },
    });
  }
  /** Skip/pause advances the saved cursor without rating or changing memory. */
  skipCard(step: SessionStep, cardId: string, pause = false) {
    return this.change(
      (data) => {
        const session = data.sessions.find((s) => s.id === step.id);
        if (!session || !matchesSessionStep(session, step, cardId)) {
          throw new Error('This session changed in another view. Return to Qard and resume it.');
        }
        const next = deferSiblings(
          {
            ...session,
            position: session.position + (step.learningDue === undefined ? 1 : 0),
            updatedAt: Date.now(),
            skippedIds: [...new Set([...(session.skippedIds ?? []), cardId])],
            ...(session.repeatLearning
              ? { learning: session.learning?.filter((entry) => entry.cardId !== cardId) ?? [] }
              : {}),
          },
          data.states,
          Date.now(),
        );
        return {
          ...data,
          states: pause ? this.pauseState(data.states, cardId, true) : data.states,
          sessions: data.sessions.flatMap((s) =>
            s.id !== step.id ? [s] : hasRemainingSession(next) ? [next] : [],
          ),
        };
      },
      () => {
        this.undo = undefined;
      },
    );
  }
  /** Adds migrated schedules. Existing Qard states always win. */
  requireContentCheck(cardId: string, now = Date.now()) {
    if (!/^[A-Za-z0-9_-]+$/.test(cardId)) {
      return Promise.reject(new Error('A stable card ID is required.'));
    }
    return this.change((data) => {
      const state = data.states[cardId] ?? {
        cardId,
        interval: 0,
        ease: 2.5,
        reviewCount: 0,
        lapses: 0,
      };
      return {
        ...data,
        sessions: data.sessions.map((session) =>
          session.learning?.some((entry) => entry.cardId === cardId)
            ? {
                ...session,
                learning: session.learning.map((entry) =>
                  entry.cardId === cardId
                    ? { ...entry, due: Math.min(state.due ?? now, now) }
                    : entry,
                ),
              }
            : session,
        ),
        states: Object.assign(Object.create(null) as Record<string, ReviewState>, data.states, {
          [cardId]: { ...state, due: Math.min(state.due ?? now, now), needsContentCheck: true },
        }),
      };
    });
  }
  importStates(states: ReviewState[], importedHistory: ReviewEvent[] = []) {
    const valid = states.filter(
      (s) =>
        /^[A-Za-z0-9_-]+$/.test(s.cardId) &&
        Number.isFinite(s.interval) &&
        Number.isFinite(s.ease) &&
        s.ease > 0 &&
        Number.isSafeInteger(s.reviewCount) &&
        s.reviewCount >= 0 &&
        s.interval >= 0,
    );
    if (!valid.length) {
      return Promise.resolve();
    }
    return this.change((data) => {
      const next = Object.assign(Object.create(null) as Record<string, ReviewState>, data.states);
      const added = new Set(valid.filter((s) => !next[s.cardId]).map((s) => s.cardId));
      const events = importedHistory.filter(
        (e) =>
          added.has(e.cardId) &&
          [1, 2, 3, 4].includes(e.rating) &&
          Number.isFinite(new Date(e.at).getTime()),
      );
      const byCard = new Map<string, ReviewEvent[]>();
      for (const event of events) {
        const list = byCard.get(event.cardId) ?? [];
        list.push(event);
        byCard.set(event.cardId, list);
      }
      for (const state of valid) {
        if (!next[state.cardId]) {
          next[state.cardId] =
            data.settings.scheduler === 'fsrs'
              ? initializeFsrs(
                  state,
                  byCard.get(state.cardId) ?? [],
                  data.settings.desiredRetention,
                  undefined,
                  data.settings.fsrsParameters,
                )
              : state;
        }
      }
      const importedStats = readStatistics(undefined, events);
      const daily = { ...data.statistics.daily };
      for (const [day, counts] of Object.entries(importedStats.daily)) {
        daily[day] = counts.map((n, i) => n + (daily[day]?.[i] ?? 0)) as RatingCounts;
      }
      const statistics = {
        ...data.statistics,
        daily,
        cards: Object.assign(
          Object.create(null) as Record<string, RatingCounts>,
          data.statistics.cards,
          importedStats.cards,
        ),
      };
      return {
        ...data,
        states: next,
        history: [
          ...data.history,
          ...events.map((event) => ({ ...event, introduced: false })),
        ].sort((a, b) => a.at - b.at),
        statistics,
      };
    });
  }
  link(cardId: string, link: CardLink) {
    return this.change((data) => ({
      ...data,
      links: Object.assign(Object.create(null) as Record<string, CardLink>, data.links, {
        [cardId]: link,
      }),
    }));
  }
  /** Recent job durations (ms) by job kind, connection and model, for time-left estimates. */
  recordTiming(key: string, ms: number) {
    return this.change((data) => ({
      ...data,
      timings: { ...data.timings, [key]: [...(data.timings[key] ?? []), Math.round(ms)].slice(-9) },
    }));
  }
  /** Adds one agent run's tokens to the day's totals. */
  recordUsage(day: string, key: string, usage: Usage) {
    return this.change((data) => ({ ...data, usage: addToLog(data.usage, day, key, usage) }));
  }
  resetUsage() {
    return this.change((data) => ({ ...data, usage: {} }));
  }
  async startSession(
    cards: QardCard[],
    style: SessionStyle = 'normal',
    examId?: string,
    mode: StudyMode = 'all',
    options: SessionStart = {},
  ): Promise<SavedSession> {
    if (
      !cards.length ||
      cards.some((c) => !c.stable || c.duplicateId || !stableId(c.id)) ||
      new Set(cards.map((c) => c.id)).size !== cards.length
    ) {
      throw new Error('These cards need unique, stable IDs before saving a session.');
    }
    const now = Date.now(),
      decks = [...new Set(cards.map((c) => c.deck))];
    const session: SavedSession = {
      id: crypto.randomUUID(),
      title: decks.join(', '),
      cardIds: cards.map((c) => c.id),
      position: 0,
      style,
      results: [],
      createdAt: now,
      updatedAt: now,
      mode,
      ...(options.extraNew ? { extraNew: true as const } : {}),
      ...(examId ? { examId } : {}),
      ...(options.preparation ? { preparation: options.preparation } : {}),
    };
    await this.change((data) => {
      if (cards.some((c) => data.states[c.id]?.paused)) {
        throw new Error('Some cards are paused. Resume them before starting a session.');
      }
      if (
        style !== 'cram' &&
        data.settings.scheduling &&
        data.settings.burySiblings &&
        cards.some((c) => isBuried(data.states[c.id], now))
      ) {
        throw new Error(
          'Some related cards are deferred until tomorrow. Use cram to study them today.',
        );
      }
      if (
        style === 'normal' &&
        !examId &&
        data.settings.scheduling &&
        data.settings.scheduler === 'fsrs'
      ) {
        session.repeatLearning = true;
        session.learning = [];
      }
      if (style === 'normal' && !examId) {
        const paced = paceCards(cards, data, options, now);
        if (!paced.batch.length) {
          throw new Error(
            'Your daily new-card allowance is complete. Choose extra new cards to study more today.',
          );
        }
        session.cardIds = paced.batch.map((card) => card.id);
        session.remainingIds = paced.remaining.map((card) => card.id);
      }
      return { ...data, sessions: [...data.sessions, session] };
    });
    return session;
  }
  async resumeSession(id: string, cards: QardCard[]) {
    let resolved: ReturnType<typeof resolveSession> | undefined;
    await this.change((data) => {
      const session = data.sessions.find((s) => s.id === id);
      if (!session) {
        throw new Error('This session has already finished or was discarded.');
      }
      // Older single-pass deck sessions gain learning repeats when resumed under FSRS.
      const repeatLearning =
        session.style === 'normal' &&
        !session.examId &&
        data.settings.scheduling &&
        data.settings.scheduler === 'fsrs';
      const prepared: SavedSession = repeatLearning
        ? {
            ...session,
            repeatLearning: true,
            learning: session.cardIds.slice(0, session.position).flatMap((cardId) => {
              const entry = learningReview(data.states[cardId]);
              return entry && !session.skippedIds?.includes(cardId) ? [entry] : [];
            }),
          }
        : session;
      resolved = resolveSession(prepared, cards, data.states);
      const next = resolved.session;
      return {
        ...data,
        sessions: data.sessions.flatMap((s) =>
          s.id !== id ? [s] : hasRemainingSession(next) ? [next] : [],
        ),
      };
    });
    return resolved!;
  }
  private advanceSession(
    sessions: SavedSession[],
    step: SessionStep,
    cardId: string,
    rating: Rating | undefined,
    now: number,
    state?: ReviewState,
    states: Record<string, ReviewState> = {},
  ) {
    const session = sessions.find((s) => s.id === step.id);
    if (!session || !matchesSessionStep(session, step, cardId)) {
      throw new Error('This session changed in another view. Return to Qard and resume it.');
    }
    if ((session.style === 'normal') !== (rating !== undefined)) {
      throw new Error('The session mode changed. Resume it from Qard.');
    }
    if (step.learningDue !== undefined && step.learningDue > now) {
      throw new Error('This learning card is not due yet.');
    }
    const repeat = session.repeatLearning ? learningReview(state) : undefined;
    const next = deferSiblings(
      {
        ...session,
        position: session.position + (step.learningDue === undefined ? 1 : 0),
        updatedAt: now,
        results: rating ? [...session.results, { cardId, rating }] : session.results,
        ...(session.repeatLearning
          ? {
              learning: [
                ...(session.learning ?? []).filter((entry) => entry.cardId !== cardId),
                ...(repeat ? [repeat] : []),
              ],
            }
          : {}),
      },
      states,
      now,
    );
    return sessions.flatMap((s) =>
      s.id !== step.id ? [s] : hasRemainingSession(next) ? [next] : [],
    );
  }
  advanceCram(step: SessionStep, cardId: string) {
    return this.change((data) => {
      if (data.states[cardId]?.paused) {
        throw new Error('This card is paused. Skip it or resume it before studying.');
      }
      return {
        ...data,
        sessions: this.advanceSession(data.sessions, step, cardId, undefined, Date.now()),
      };
    });
  }
  discardSession(id: string) {
    return this.change((data) => ({ ...data, sessions: data.sessions.filter((s) => s.id !== id) }));
  }
  saveExam(plan: ExamPlan) {
    if (!validExam(plan)) {
      return Promise.reject(
        new Error('Choose a name, valid exam date, study days, daily target and study material.'),
      );
    }
    return this.change((data) => ({
      ...data,
      exams: [...data.exams.filter((p) => p.id !== plan.id), readExams([plan])[0]!],
    }));
  }
  savePreparation(preparation: Preparation) {
    if (!validPreparation(preparation)) {
      return Promise.reject(
        new Error('Choose a name, a target from 1 to 100, and study material for every group.'),
      );
    }
    const saved = readPreparations([{ ...preparation, updatedAt: Date.now() }])[0]!;
    return this.change((data) => ({
      ...data,
      preparations: data.preparations.some((p) => p.id === saved.id)
        ? data.preparations.map((p) => (p.id === saved.id ? saved : p))
        : [...data.preparations, saved],
    }));
  }
  deletePreparation(id: string) {
    return this.change((data) => ({
      ...data,
      preparations: data.preparations.filter((p) => p.id !== id),
    }));
  }
  /** Applies a change of deck or topic names to every saved plan, keeping untouched plans as they are. */
  private mapSelections(data: PluginData, map: (selection: Selection) => Selection) {
    const apply = <T extends { selection: Selection }>(item: T): T => {
      const selection = map(item.selection);
      return sameValue(selection, item.selection) ? item : { ...item, selection };
    };
    return {
      exams: data.exams.map(apply),
      preparations: data.preparations.map((p) => {
        const groups = p.groups.map(apply);
        return groups.every((group, i) => group === p.groups[i])
          ? p
          : { ...p, groups, updatedAt: Date.now() };
      }),
    };
  }
  /**
   * Deck options and saved plans refer to decks and topics by name; a rename carries them across.
   * Options already set on the new name are kept.
   */
  renameGroup(rename: { deck: string; topic?: string; to: string }) {
    const deckOf = (name: string) =>
      rename.topic === undefined ? (renamedDeck(name, rename.deck, rename.to) ?? name) : name;
    const topicOf = (key: string) => {
      try {
        const [deck, topic] = JSON.parse(key) as [string, string];
        if (rename.topic === undefined) {
          return topicKey(deckOf(deck), topic);
        }
        return deck === rename.deck && topic === rename.topic ? topicKey(deck, rename.to) : key;
      } catch {
        return key;
      }
    };
    return this.change((data) => {
      let deckOptions = data.settings.deckOptions;
      if (rename.topic === undefined) {
        const moved = Object.entries(deckOptions).map(
          ([name, options]) => [deckOf(name), options, deckOf(name) !== name] as const,
        );
        if (moved.some(([, , renamed]) => renamed)) {
          deckOptions = {};
          for (const [name, options, renamed] of [...moved].sort((a, b) => +a[2] - +b[2])) {
            if (!renamed || !(name in deckOptions)) {
              deckOptions[name] = options;
            }
          }
        }
      }
      return {
        ...data,
        ...this.mapSelections(data, (selection) => ({
          ...selection,
          decks: [...new Set(selection.decks.map(deckOf))],
          topics: [...new Set(selection.topics.map(topicOf))],
        })),
        settings:
          deckOptions === data.settings.deckOptions
            ? data.settings
            : { ...data.settings, deckOptions },
      };
    });
  }
  /**
   * Saved plans keep covering topics that move into another deck: a plan with the whole old deck, or
   * with one of the moved topics, now lists each moved topic under its new deck.
   */
  moveTopics(move: { deck: string; topics: string[]; to: string }) {
    const moved = (key: string) => {
      try {
        const [deck, topic] = JSON.parse(key) as [string, string];
        return deck === move.deck && move.topics.includes(topic);
      } catch {
        return false;
      }
    };
    return this.change((data) => ({
      ...data,
      ...this.mapSelections(data, (selection) => {
        const whole = selection.decks.includes(move.deck);
        if (!whole && !selection.topics.some(moved)) {
          return selection;
        }
        const topics = [
          ...new Set([
            ...selection.topics.filter((key) => !moved(key)),
            ...move.topics
              .filter((topic) => whole || selection.topics.includes(topicKey(move.deck, topic)))
              .map((topic) => topicKey(move.to, topic)),
          ]),
        ];
        return { ...selection, topics };
      }),
    }));
  }
  deleteExam(id: string) {
    return this.change((data) => ({ ...data, exams: data.exams.filter((p) => p.id !== id) }));
  }
  recordStudy(add: StudyLog, today: string) {
    return this.change((data) => ({ ...data, study: addStudy(data.study, add, today) }));
  }
  resetStudy() {
    return this.change((data) => ({ ...data, study: {} }));
  }
  flush() {
    return this.queue;
  }
  dispose() {
    this.listeners.clear();
  }
}

/** Counts are trees of non-negative numbers; anything else is dropped. */
function counts(value: unknown, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (depth > 1) {
        out[key] = counts(item, depth - 1);
      } else if (typeof item === 'number' && Number.isFinite(item) && item >= 0) {
        out[key] = item;
      }
    }
  }
  return out;
}
function readResets(raw: unknown): Pick<PluginData, 'resets'> {
  const resets = counts(raw, 1);
  const { study, usage } = resets as { study?: number; usage?: number };
  return study || usage
    ? { resets: { ...(study ? { study } : {}), ...(usage ? { usage } : {}) } }
    : {};
}
/** Totals saved before devices were tracked become one shared entry, so no device counts them twice. */
function readTotals(raw: unknown, study: StudyLog, usage: UsageLog): Record<string, DeviceTotals> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return Object.fromEntries(
      Object.entries(raw).map(([id, entry]: [string, unknown]) => {
        const value = (entry && typeof entry === 'object' ? entry : {}) as Partial<DeviceTotals>;
        return [
          id,
          { study: counts(value.study, 2) as StudyLog, usage: counts(value.usage, 3) as UsageLog },
        ];
      }),
    );
  }
  return Object.keys(study).length || Object.keys(usage).length ? { legacy: { study, usage } } : {};
}
