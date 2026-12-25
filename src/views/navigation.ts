import type { QardCard } from '../cards/card-types';
import type { CardDraft } from '../cards/card-writer';
import type { Selection, SessionStyle } from '../review/session';
import type { SavedSession } from '../review/saved-session';

export type Screen =
  | { kind: 'library' }
  | { kind: 'deck'; deck: string }
  | { kind: 'card'; card: QardCard }
  | {
      kind: 'editor' | 'generate-cards';
      draft?: Partial<CardDraft>;
      /** A new value opens a fresh editor with the same draft, as after "Add card". */
      serial?: number;
      notice?: string;
    }
  | { kind: 'builder'; selection: Selection }
  | {
      kind: 'study';
      cards: QardCard[];
      serial: number;
      style?: SessionStyle;
      session?: SavedSession;
      notice?: string;
    }
  | { kind: 'tests' }
  | { kind: 'new-test'; prompt?: string; serial: number }
  | { kind: 'plan' | 'take' | 'results' | 'test-cards'; folder: string }
  | { kind: 'review'; folder: string; question?: string }
  | { kind: 'exams' | 'preparation' | 'today' | 'learn' | 'usage' | 'source-updates' | 'time' }
  /** Statistics for one deck with its subdecks, or for every card. */
  | { kind: 'statistics'; deck?: string }
  | { kind: 'map-course'; folder?: string }
  | { kind: 'check' | 'lesson'; path: string }
  | { kind: 'course'; path: string; objective?: string; serial: number };

export type TestNav = {
  library: () => void;
  tests: () => void;
  newTest: (prompt?: string) => void;
  plan: (folder: string) => void;
  take: (folder: string) => void;
  results: (folder: string) => void;
  review: (folder: string, question?: string) => void;
  cards: (folder: string) => void;
};

export type LearnNav = {
  library: () => void;
  today: () => void;
  learn: () => void;
  mapCourse: (folder?: string) => void;
  course: (path: string, objective?: string) => void;
  check: (path: string) => void;
  lesson: (path: string) => void;
  studyDue: (deck: string, topic?: string) => void;
  studyNew?: (deck: string) => void;
  usage?: () => void;
  time?: () => void;
};

export interface UiRequest {
  serial: number;
  kind:
    | 'builder'
    | 'create'
    | 'library'
    | 'exams'
    | 'preparation'
    | 'generate-cards'
    | 'tests'
    | 'new-test'
    | 'today'
    | 'learn'
    | 'lesson'
    | 'usage'
    | 'statistics'
    | 'source-updates'
    | 'time';
  selection?: Selection;
  draft?: Partial<CardDraft>;
  path?: string;
}

/** Screens that only exist for AI features. With AI off they fall back to the library. */
export const AI_SCREENS: ReadonlySet<Screen['kind']> = new Set<Screen['kind']>([
  'generate-cards',
  'tests',
  'new-test',
  'plan',
  'take',
  'results',
  'review',
  'test-cards',
  'learn',
  'map-course',
  'course',
  'check',
  'lesson',
  'usage',
]);
