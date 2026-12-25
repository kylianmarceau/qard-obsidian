import { failureDays, needsRepair } from '../review/card-repair';
import { AI_SCREENS, type Screen } from './navigation';
import { SavedSessions } from '../components/SavedSessions';
import { ExamPlanner } from '../components/ExamPlanner';
import { PreparationView } from '../components/preparation/PreparationView';
import { SourceUpdates, SourceUpdatesRow } from '../components/SourceUpdates';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ChevronRight, AlertCircle, BarChart3 } from 'lucide-react';
import { QardLogo } from '../components/QardLogo';
import { LibraryTabs } from '../components/library/LibraryHeader';
import type { Deck, QardCard } from '../cards/card-types';
import type { CardDraft } from '../cards/card-writer';
import type { Selection, SessionStyle, StudyMode } from '../review/session';
import { hasRemainingSession, savedRound } from '../review/saved-session';
import {
  buildDeckTree,
  buildDecks,
  deckLineage,
  deckPath,
  findDeckNode,
  matchesSearch,
  renamedDeck,
  topicKey,
} from '../decks/deck-index';
import { studySources } from '../vault-access';
import { DeckBrowser } from '../components/DeckBrowser';
import { DeckOptions } from '../components/DeckOptions';
import { TopicBrowser } from '../components/TopicBrowser';
import { CardPreview } from '../components/CardPreview';
import { GenerateFlashcards } from '../components/GenerateFlashcards';
import { ResumeFlashcards } from '../components/ResumeFlashcards';
import { CardEditor } from '../components/CardEditor';
import { StudySessionBuilder } from '../components/StudySessionBuilder';
import { StudyView } from './StudyView';
import { ResumeTest, TestsBrowser } from '../components/tests/TestsBrowser';
import { NewTest } from '../components/tests/NewTest';
import { DeleteLearnItem } from '../components/learn/DeleteLearnItem';
import { DeleteTest } from '../components/tests/DeleteTest';
import { PlanView } from '../components/tests/PlanView';
import { TakeTest } from '../components/tests/TakeTest';
import { TestResults } from '../components/tests/TestResults';
import { ReviewAnswers } from '../components/tests/ReviewAnswers';
import { SuggestedCards } from '../components/tests/SuggestedCards';
import type { TestNav } from './navigation';
import { CourseView } from '../components/learn/CourseView';
import { LearnBrowser } from '../components/learn/LearnBrowser';
import { MapCourse } from '../components/learn/MapCourse';
import { TodayRow, TodayView } from '../components/learn/TodayView';
import { CheckView } from '../components/learn/CheckView';
import { LessonView } from '../components/learn/LessonView';
import type { LearnNav } from './navigation';
import { todayDueCards } from '../review/today-cards';
import type { SessionStart } from '../review/review-store';
import { preparationProgress, type Preparation } from '../preparation/preparation';
import { scheduler, isBuried } from '../review/scheduler';
import { ignoresStudyKey, studyActionFor } from '../review/keyboard';
import { aiOn } from '../settings/settings';
import { RunningJobs } from '../components/jobs/RunningJobs';
import { StatisticsView } from '../components/statistics/StatisticsView';
import { UsageView } from '../components/usage/UsageView';
import type { QardServices } from './services';
import type { UiRequest } from './navigation';
import { StudyTimeView } from '../components/usage/StudyTimeView';
import type { StudyContext } from '../time/study-time';
/** "Notes/Courses/DS346/DS346 Mastery.md" → "DS346". */
const courseName = (path: string) =>
  path
    .split('/')
    .pop()!
    .replace(/\.md$/, '')
    .replace(/ mastery$/i, '');
const LIBRARY: Screen = { kind: 'library' };
const LEARN_SCREENS = ['today', 'learn', 'map-course', 'course', 'check', 'lesson'];
const TEST_LABEL: Record<string, string> = {
  plan: 'Plan',
  take: '',
  results: 'Results',
  review: 'Review',
  'test-cards': 'Suggested cards',
};
export function QardApp({ services, request }: { services: QardServices; request?: UiRequest }) {
  const reviews = useSyncExternalStore(services.reviews.subscribe, services.reviews.getSnapshot);
  const index = useSyncExternalStore(services.index.subscribe, services.index.getSnapshot);
  const [rawScreen, setScreen] = useState<Screen>(LIBRARY),
    [search, setSearch] = useState('');
  // With AI off, AI screens and requests show the library. Turning it back on restores them.
  const ai = aiOn(reviews.settings);
  const screen = ai || !AI_SCREENS.has(rawScreen.kind) ? rawScreen : LIBRARY;
  const [issues, setIssues] = useState(false);
  const [sessionMessage, setSessionMessage] = useState('');
  useEffect(() => {
    if (!request) {
      return;
    }
    if (request.kind === 'builder') {
      setScreen({
        kind: 'builder',
        selection: request.selection || { decks: [], topics: [], cards: [] },
      });
    } else if (request.kind === 'create') {
      setScreen({ kind: 'editor', draft: request.draft });
    } else if (request.kind === 'new-test') {
      setScreen({ kind: 'new-test', serial: request.serial });
    } else if (request.kind === 'tests') {
      setScreen({ kind: 'tests' });
    } else if (request.kind === 'exams') {
      setScreen({ kind: 'exams' });
    } else if (request.kind === 'preparation') {
      setScreen({ kind: 'preparation' });
    } else if (request.kind === 'generate-cards') {
      setScreen({ kind: 'generate-cards', draft: request.draft });
    } else if (
      request.kind === 'today' ||
      request.kind === 'learn' ||
      request.kind === 'usage' ||
      request.kind === 'time' ||
      request.kind === 'statistics' ||
      request.kind === 'source-updates'
    ) {
      setScreen({ kind: request.kind });
    } else if (request.kind === 'lesson' && request.path) {
      setScreen({ kind: 'lesson', path: request.path });
    } else {
      setScreen({ kind: 'library' });
    }
  }, [request]);
  const [repairOnly, setRepairOnly] = useState(false);
  const repairDays = useMemo(
    () => failureDays(reviews.history, reviews.states),
    [reviews.history, reviews.states],
  );
  const repairCount = index.cards.filter((c) =>
    needsRepair(reviews.states[c.id], repairDays.get(c.id)),
  ).length;
  const filtered = useMemo(
    () =>
      search.trim() || repairOnly
        ? buildDecks(
            index.cards.filter(
              (c) =>
                matchesSearch(c, search) &&
                (!repairOnly || needsRepair(reviews.states[c.id], repairDays.get(c.id))),
            ),
          )
        : index.decks,
    [index, search, repairOnly, reviews.states, repairDays],
  );
  const activeDeck =
    screen.kind === 'deck' ? screen.deck : screen.kind === 'card' ? screen.card.deck : '';
  const deckList = repairOnly ? filtered : index.decks;
  const deckTree = useMemo(() => buildDeckTree(deckList), [deckList]);
  const deckNode = activeDeck ? findDeckNode(deckTree, activeDeck) : undefined;
  // A parent that only groups subdecks still opens as a page listing them.
  const deck: Deck | undefined =
    deckList.find((d) => d.name === activeDeck) ??
    (deckNode?.children.length
      ? { name: activeDeck, topics: [], cards: [], files: [] }
      : undefined);
  const parentDeck = deckNode ? deckLineage(deckNode.name)[1] : undefined;
  const generateCards = (draft?: Partial<CardDraft>) =>
    setScreen({ kind: 'generate-cards', draft });
  const library = () => {
    setScreen({ kind: 'library' });
  };
  const plans = () => setScreen({ kind: 'exams' });
  const preparation = () => setScreen({ kind: 'preparation' });
  /** Notes first, then the deck options and exam plans that refer to the old name. */
  const renameGroup = async (deck: string, topic: string | undefined, to: string) => {
    const done = await services.writer.renameGroup(deck, topic, to);
    await services.reviews.renameGroup(done);
    return done;
  };
  const builder = (selection: Selection = { decks: [], topics: [], cards: [] }) =>
    setScreen({ kind: 'builder', selection });
  const [optionsFor, setOptionsFor] = useState<string>();
  const deckOptions = optionsFor !== undefined &&
    (screen.kind === 'library' || screen.kind === 'deck') && (
      <DeckOptions
        key={optionsFor}
        deck={optionsFor}
        settings={reviews.settings}
        close={() => setOptionsFor(undefined)}
        save={(options) =>
          services.reviews.saveSettings({
            ...services.reviews.getSnapshot().settings,
            deckOptions: options,
          })
        }
      />
    );
  const start = useCallback(
    async (
      cards: QardCard[],
      style: SessionStyle = 'normal',
      examId?: string,
      mode?: StudyMode,
      options?: SessionStart,
    ) => {
      if (!cards.length) {
        throw new Error('No cards are available for this session.');
      }
      const ready = await services.writer.ensureStable(cards);
      const session = options
        ? await services.reviews.startSession(ready, style, examId, mode, options)
        : await services.reviews.startSession(ready, style, examId, mode);
      setSessionMessage('');
      setScreen({
        kind: 'study',
        cards: session.cardIds.map((id) => ready.find((card) => card.id === id)!),
        serial: Date.now(),
        style,
        session,
      });
    },
    [services],
  );
  const resume = async (id: string) => {
    if (services.index.getSnapshot().loading) {
      throw new Error('Wait for your cards to finish loading.');
    }
    const result = await services.reviews.resumeSession(id, services.index.getSnapshot().cards);
    const notice = result.skipped
      ? `${result.skipped} unavailable, paused, deferred or ambiguous cards were skipped. Your remaining card order is preserved.`
      : '';
    if (!hasRemainingSession(result.session)) {
      setSessionMessage(
        'This session has no remaining available cards. Completed reviews are saved.',
      );
      library();
      return;
    }
    setSessionMessage('');
    setScreen({
      kind: 'study',
      cards: result.cards,
      serial: Date.now(),
      style: result.session.style,
      session: result.session,
      notice,
    });
  };
  /** One round of a preparation group, or the rest of an unfinished one. Learning cards repeat within it. */
  const practise = (preparation: Preparation, groupId: string) => {
    const { states, history, sessions } = services.reviews.getSnapshot(),
      { cards } = services.index.getSnapshot();
    const unfinished = savedRound(sessions, preparation.id, groupId);
    if (unfinished) {
      return resume(unfinished.id);
    }
    const { groups } = preparationProgress(preparation, cards, states, history);
    const queue = groups.find((item) => item.group.id === groupId)?.queue ?? [];
    return start(queue, 'normal', undefined, 'all', {
      extraNew: true,
      preparation: { id: preparation.id, group: groupId },
    });
  };
  const study = screen.kind === 'study';
  const deskShell = screen.kind === 'library' || screen.kind === 'deck';
  const libraryShell =
    deskShell || ['tests', 'learn', 'exams', 'preparation', 'builder'].includes(screen.kind);
  const dueCount = todayDueCards(index.cards, reviews.states).length;
  useEffect(() => {
    // StudyView owns focus and its shortcuts during a card session.
    if (study) {
      return;
    }
    const doc = services.host.ownerDocument;
    let focused = false;
    const setFocus = (enabled: boolean) => {
      focused = enabled;
      services.setFocus(enabled);
    };
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !services.isActive() || ignoresStudyKey(event)) {
        return;
      }
      const keys = services.reviews.getSnapshot().settings.studyKeys;
      if (studyActionFor(event, keys) === 'focus') {
        event.preventDefault();
        event.stopPropagation();
        setFocus(!focused);
      } else if (event.key === 'Escape' && focused) {
        event.preventDefault();
        event.stopPropagation();
        setFocus(false);
      }
    };
    const off = services.app.workspace.on('active-leaf-change', () => {
      if (!services.isActive()) {
        setFocus(false);
      }
    });
    doc.addEventListener('keydown', handler, true);
    return () => {
      doc.removeEventListener('keydown', handler, true);
      services.app.workspace.offref(off);
      setFocus(false);
    };
  }, [services, study]);
  const nav = useMemo<TestNav>(
    () => ({
      library: () => setScreen({ kind: 'library' }),
      tests: () => setScreen({ kind: 'tests' }),
      newTest: (prompt) => setScreen({ kind: 'new-test', prompt, serial: Date.now() }),
      plan: (folder) => setScreen({ kind: 'plan', folder }),
      take: (folder) => setScreen({ kind: 'take', folder }),
      results: (folder) => setScreen({ kind: 'results', folder }),
      review: (folder, question) => setScreen({ kind: 'review', folder, question }),
      cards: (folder) => setScreen({ kind: 'test-cards', folder }),
    }),
    [],
  );
  const learnNav = useMemo<LearnNav>(
    () => ({
      library: () => setScreen({ kind: 'library' }),
      today: () => setScreen({ kind: 'today' }),
      learn: () => setScreen({ kind: 'learn' }),
      mapCourse: (folder) => setScreen({ kind: 'map-course', folder }),
      usage: () => setScreen({ kind: 'usage' }),
      time: () => setScreen({ kind: 'time' }),
      course: (path, objective) =>
        setScreen({ kind: 'course', path, objective, serial: Date.now() }),
      check: (path) => setScreen({ kind: 'check', path }),
      lesson: (path) => setScreen({ kind: 'lesson', path }),
      // Today reviews only cards already in rotation, most overdue first.
      studyNew: (deck) => {
        const data = services.reviews.getSnapshot();
        const cards = services.index
          .getSnapshot()
          .cards.filter(
            (card) =>
              card.deck === deck &&
              !card.duplicateId &&
              !data.states[card.id]?.reviewCount &&
              scheduler.isDue(data.states[card.id], Date.now()),
          );
        void start(cards, 'normal', undefined, 'new').catch((e) =>
          setSessionMessage((e as Error).message),
        );
      },
      studyDue: (deck, topic) => {
        void start(
          todayDueCards(
            services.index.getSnapshot().cards,
            services.reviews.getSnapshot().states,
          ).filter((card) => card.deck === deck && (topic === undefined || card.topic === topic)),
          'normal',
          undefined,
          'due',
        ).catch((e) => setSessionMessage((e as Error).message));
      },
    }),
    [services, start],
  );
  const onLearn = LEARN_SCREENS.includes(screen.kind);
  const learnPath = 'path' in screen ? screen.path : '';
  const learnLabel =
    screen.kind === 'today'
      ? 'Today'
      : screen.kind === 'map-course'
        ? 'Map a course'
        : screen.kind === 'course'
          ? learnPath
              .split('/')
              .pop()!
              .replace(/\.md$/, '')
              .replace(/ mastery$/i, '')
          : screen.kind === 'check'
            ? 'Check'
            : screen.kind === 'lesson'
              ? 'Lesson'
              : '';
  const testFolder = 'folder' in screen ? screen.folder : '';
  const testEntry = testFolder ? services.tests.get(testFolder) : undefined;
  const testTitle = testEntry?.test?.title || testEntry?.plan?.title || '';
  const onTests = ['tests', 'new-test', 'plan', 'take', 'results', 'review', 'test-cards'].includes(
    screen.kind,
  );
  // Study time: what this screen is, and for which course. Card study reports each card's deck itself.
  useSyncExternalStore(services.learn.subscribe, services.learn.getSnapshot);
  useSyncExternalStore(services.tests.subscribe, services.tests.getSnapshot);
  const context = ((): StudyContext | undefined => {
    if (screen.kind === 'study') {
      return undefined;
    }
    if (screen.kind === 'lesson') {
      return { activity: 'lessons', course: services.learn.lessonAt(screen.path)?.course };
    }
    if (screen.kind === 'check') {
      return { activity: 'checks', course: services.learn.checkAt(screen.path)?.course };
    }
    if (screen.kind === 'course') {
      return { activity: 'planning', course: courseName(screen.path) };
    }
    if (onLearn) {
      return {
        activity: 'planning',
        course:
          screen.kind === 'map-course' && screen.folder
            ? screen.folder.split('/').pop()
            : undefined,
      };
    }
    if (onTests) {
      const mastery = testFolder ? services.tests.get(testFolder)?.test?.mastery : undefined;
      return { activity: 'tests', course: mastery ? courseName(mastery) : undefined };
    }
    return { activity: 'browsing', course: activeDeck || undefined };
  })();
  const activity = context?.activity,
    course = context?.course;
  useEffect(() => {
    if (activity) {
      services.time?.set(services.owner, { activity, course });
    }
  }, [services, activity, course]);
  return (
    <div
      className={[
        'qard-app',
        study ? 'qard-is-studying' : '',
        libraryShell ? 'qard-library-shell' : '',
        deskShell ? 'qard-desk-shell' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <main className="qard-main">
        {!study && (
          <header className="qard-topbar">
            <nav className="qard-breadcrumb" aria-label="Breadcrumb">
              <button className="qard-wordmark" onClick={library} aria-label="Qard — all decks">
                <QardLogo size={19} />
                Qard
              </button>
              {!deskShell &&
                (onLearn ? (
                  <>
                    {ai && (
                      <>
                        <ChevronRight size={14} />
                        <button onClick={learnNav.learn}>Learn</button>
                      </>
                    )}
                    {learnLabel && (
                      <>
                        <ChevronRight size={14} />
                        <span>{learnLabel}</span>
                      </>
                    )}
                  </>
                ) : onTests ? (
                  <>
                    <ChevronRight size={14} />
                    <button onClick={nav.tests}>Tests</button>
                    {screen.kind === 'new-test' && (
                      <>
                        <ChevronRight size={14} />
                        <span>New</span>
                      </>
                    )}
                    {testFolder && (
                      <>
                        <ChevronRight size={14} />
                        {screen.kind === 'take' ? (
                          <span>{testTitle || 'Test'}</span>
                        ) : (
                          <button
                            onClick={() =>
                              testEntry?.test ? nav.results(testFolder) : nav.plan(testFolder)
                            }
                          >
                            {testTitle || 'Test'}
                          </button>
                        )}
                        {TEST_LABEL[screen.kind] && (
                          <>
                            <ChevronRight size={14} />
                            <span>{TEST_LABEL[screen.kind]}</span>
                          </>
                        )}
                      </>
                    )}
                  </>
                ) : activeDeck ? (
                  <>
                    <ChevronRight size={14} />
                    <button onClick={() => setScreen({ kind: 'deck', deck: activeDeck })}>
                      {activeDeck}
                    </button>
                    {screen.kind === 'card' && (
                      <>
                        <ChevronRight size={14} />
                        <span>{screen.card.topic}</span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <ChevronRight size={14} />
                    <span>
                      {screen.kind === 'exams'
                        ? 'Exam plans'
                        : screen.kind === 'preparation'
                          ? 'Preparation'
                          : screen.kind === 'source-updates'
                            ? 'Source updates'
                            : screen.kind === 'builder'
                              ? 'Study'
                              : screen.kind === 'statistics'
                                ? 'Statistics'
                                : screen.kind === 'usage'
                                  ? 'Token usage'
                                  : screen.kind === 'generate-cards'
                                    ? 'Generate flashcards'
                                    : screen.kind === 'time'
                                      ? 'Study time'
                                      : 'New card'}
                    </span>
                  </>
                ))}
            </nav>
            <div className="qard-topbar-actions">
              <button
                className="qard-statistics-link"
                aria-label="Study statistics"
                aria-current={screen.kind === 'statistics' ? 'page' : undefined}
                onClick={() => setScreen({ kind: 'statistics' })}
              >
                <BarChart3 size={16} />
                <span>Statistics</span>
              </button>
              {onTests && testFolder && (
                <DeleteTest
                  key={testFolder}
                  services={services}
                  folder={testFolder}
                  deleted={nav.tests}
                />
              )}
              {onLearn && ['course', 'lesson', 'check'].includes(screen.kind) && (
                <DeleteLearnItem
                  key={learnPath}
                  services={services}
                  kind={screen.kind as 'course' | 'lesson' | 'check'}
                  path={learnPath}
                  deleted={learnNav.learn}
                />
              )}
              {ai && (
                <RunningJobs
                  services={services}
                  nav={nav}
                  learnNav={learnNav}
                  flashcards={() => generateCards()}
                />
              )}
            </div>
          </header>
        )}
        <div
          className={
            study
              ? 'qard-study-container'
              : deskShell
                ? 'qard-page qard-page-library qard-page-desk'
                : screen.kind === 'builder'
                  ? 'qard-page qard-page-library qard-page-setup'
                  : screen.kind === 'review'
                    ? 'qard-page qard-page-review'
                    : screen.kind === 'source-updates'
                      ? 'qard-page qard-page-wide'
                      : ['library', 'tests', 'learn', 'exams', 'preparation'].includes(screen.kind)
                        ? 'qard-page qard-page-library'
                        : 'qard-page'
          }
        >
          {deskShell && (
            <LibraryTabs
              active="decks"
              decks={library}
              tests={ai ? nav.tests : undefined}
              learn={ai ? learnNav.learn : undefined}
              plans={plans}
              preparation={preparation}
            />
          )}
          {!study && sessionMessage && <p role="status">{sessionMessage}</p>}
          {!study &&
            !onTests &&
            !onLearn &&
            screen.kind !== 'statistics' &&
            index.issues.length > 0 && (
              <div className="qard-index-issues">
                <button onClick={() => setIssues(!issues)} aria-expanded={issues}>
                  <AlertCircle size={16} />
                  {index.issues.length} note {index.issues.length === 1 ? 'issue' : 'issues'} to
                  check
                </button>
                {issues && (
                  <ul>
                    {index.issues.slice(0, 50).map((issue, i) => (
                      <li key={i}>
                        <strong>
                          {issue.file}:{issue.line + 1}
                        </strong>
                        {' — '}
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          {deckOptions}
          {screen.kind === 'library' && (
            <DeckBrowser
              hideNavigation
              nested={!search.trim() && !repairOnly}
              studyDecks={(names) => builder({ decks: names, topics: [], cards: [] })}
              options={setOptionsFor}
              dueCount={dueCount}
              viewToday={learnNav.today}
              remove={(name) => services.writer.deleteGroup(name)}
              rename={async (name, to) => {
                await renameGroup(name, undefined, to);
              }}
              decks={filtered}
              repairFilter={{
                active: repairOnly,
                count: repairCount,
                toggle: () => setRepairOnly((v) => !v),
              }}
              search={search}
              onSearch={setSearch}
              open={(name) => setScreen({ kind: 'deck', deck: name })}
              create={() => setScreen({ kind: 'editor' })}
              study={() => builder()}
              loading={index.loading}
              tests={ai ? nav.tests : undefined}
              newTest={ai ? () => nav.newTest() : undefined}
              learn={ai ? learnNav.learn : undefined}
              plans={plans}
              preparation={preparation}
              resume={
                !search.trim() && (
                  <>
                    <SavedSessions services={services} resume={resume} />
                    {services.sourceSync && (
                      <SourceUpdatesRow
                        service={services.sourceSync}
                        open={() => setScreen({ kind: 'source-updates' })}
                      />
                    )}
                    {ai && (
                      <>
                        <TodayRow services={services} nav={learnNav} includeCards={false} />
                        <ResumeTest services={services} nav={nav} />
                        {services.flashcards && (
                          <ResumeFlashcards
                            service={services.flashcards}
                            open={() => generateCards()}
                          />
                        )}
                      </>
                    )}
                  </>
                )
              }
            />
          )}
          {screen.kind === 'deck' &&
            (deck ? (
              <>
                <TopicBrowser
                  back={parentDeck ? () => setScreen({ kind: 'deck', deck: parentDeck }) : library}
                  backLabel={parentDeck ? deckPath(parentDeck).at(-1) : undefined}
                  title={deckNode?.label}
                  subdecks={deckNode?.children}
                  openDeck={(name) => {
                    setSearch('');
                    setScreen({ kind: 'deck', deck: name });
                  }}
                  studyDecks={(names) => builder({ decks: names, topics: [], cards: [] })}
                  moveTopics={async (topics, to) => {
                    const move = await services.writer.moveTopics(deck.name, topics, to);
                    await services.reviews.moveTopics(move);
                  }}
                  resume={<SavedSessions services={services} resume={resume} deck={deck.name} />}
                  states={reviews.states}
                  repairDays={repairDays}
                  key={deck.name}
                  deck={deck}
                  options={() => setOptionsFor(deck.name)}
                  statistics={() => setScreen({ kind: 'statistics', deck: deck.name })}
                  management={{
                    decks: index.decks,
                    move: async (cards, destination) => {
                      await services.writer.move(cards, destination);
                      setSearch('');
                      setScreen({ kind: 'deck', deck: destination.deck.trim() });
                    },
                    reverse: (cards) => services.writer.addReverses(cards),
                    linkSource: services.sourceSync
                      ? {
                          notes: () =>
                            studySources(services.app, [
                              services.reviews.getSnapshot().settings.tests.folder,
                            ]),
                          link: async (cards, path) => {
                            await services.writer.validateSelection(cards);
                            const ready = await services.writer.ensureStable(cards);
                            return services.sourceSync!.linkMany(
                              ready.map((card) => card.id),
                              path,
                            );
                          },
                        }
                      : undefined,
                    update: async (cards, action) => {
                      await services.writer.validateSelection(cards);
                      const ready = await services.writer.ensureStable(cards);
                      await services.reviews.updateCards(
                        ready.map((card) => card.id),
                        action,
                      );
                    },
                  }}
                  removeDeck={
                    deck.cards.length
                      ? async () => {
                          await services.writer.deleteGroup(deck.name);
                          setSearch('');
                          library();
                        }
                      : undefined
                  }
                  removeTopic={(topic) => services.writer.deleteGroup(deck.name, topic)}
                  renameDeck={async (to) => {
                    const done = await renameGroup(deck.name, undefined, to);
                    setSearch('');
                    setScreen({
                      kind: 'deck',
                      deck: renamedDeck(deck.name, done.deck, done.to) ?? done.to,
                    });
                  }}
                  renameTopic={async (topic, to) => {
                    await renameGroup(deck.name, topic, to);
                  }}
                  select={(card) => setScreen({ kind: 'card', card })}
                  study={(topic) =>
                    builder(
                      topic
                        ? { decks: [], topics: [topicKey(deck.name, topic)], cards: [] }
                        : // A deck with subdecks studies them together.
                          { decks: deckNode?.decks ?? [deck.name], topics: [], cards: [] },
                    )
                  }
                  create={(topic) =>
                    setScreen({
                      kind: 'editor',
                      draft: topic ? { deck: deck.name, topic } : { deck: deck.name },
                    })
                  }
                  generate={
                    services.flashcards && ai ? () => generateCards({ deck: deck.name }) : undefined
                  }
                />
              </>
            ) : (
              <div className="qard-empty">
                <h2>No cards in this deck.</h2>
                <p>The notes may have changed, or your search excludes them.</p>
                <button
                  onClick={() => {
                    setSearch('');
                    library();
                  }}
                >
                  Back to all decks
                </button>
              </div>
            ))}
          {screen.kind === 'card' && (
            <CardPreview
              key={screen.card.id}
              card={screen.card}
              services={services}
              back={() => setScreen({ kind: 'deck', deck: screen.card.deck })}
              study={() => builder({ decks: [], topics: [], cards: [screen.card.id] })}
              changed={(card) => setScreen({ kind: 'card', card })}
            />
          )}
          {screen.kind === 'editor' && (
            <>
              {screen.notice && (
                <p className="qard-editor-notice" role="status">
                  {screen.notice}
                </p>
              )}
              <CardEditor
                key={screen.serial ?? JSON.stringify(screen.draft)}
                services={services}
                initial={screen.draft}
                focusFront={screen.serial !== undefined}
                generate={services.flashcards && ai ? generateCards : undefined}
                cancelLabel={screen.serial !== undefined ? 'Done' : 'Cancel'}
                cancel={() =>
                  // After adding cards, Done shows the deck they went into.
                  screen.serial !== undefined && screen.draft?.deck
                    ? setScreen({ kind: 'deck', deck: screen.draft.deck })
                    : library()
                }
                saved={(card) => {
                  setSearch('');
                  setScreen({ kind: 'card', card });
                }}
                addAnother={(draft, card) =>
                  setScreen({
                    kind: 'editor',
                    draft,
                    serial: Date.now(),
                    notice: `Card saved to ${card.topic}.`,
                  })
                }
              />
            </>
          )}
          {screen.kind === 'generate-cards' && services.flashcards && (
            <GenerateFlashcards
              services={services}
              initial={screen.draft}
              back={library}
              openDeck={(deck) => {
                setSearch('');
                setScreen({ kind: 'deck', deck });
              }}
            />
          )}
          {screen.kind === 'source-updates' && services.sourceSync && (
            <SourceUpdates services={services} back={library} />
          )}
          {screen.kind === 'builder' && (
            <StudySessionBuilder
              key={JSON.stringify(screen.selection)}
              services={services}
              cards={index.cards}
              decks={index.decks}
              initial={screen.selection}
              start={(cards, style, mode, options) => start(cards, style, undefined, mode, options)}
              back={library}
            />
          )}
          {screen.kind === 'exams' && (
            <ExamPlanner
              services={services}
              back={library}
              tests={ai ? nav.tests : undefined}
              learn={ai ? learnNav.learn : undefined}
              start={(cards, examId) => start(cards, 'normal', examId)}
              preparation={preparation}
              resume={resume}
              test={ai ? nav.newTest : undefined}
            />
          )}
          {screen.kind === 'preparation' && (
            <PreparationView
              services={services}
              decks={library}
              tests={ai ? nav.tests : undefined}
              learn={ai ? learnNav.learn : undefined}
              plans={plans}
              practise={practise}
            />
          )}
          {screen.kind === 'tests' && (
            <TestsBrowser
              services={services}
              nav={nav}
              learn={learnNav.learn}
              plans={plans}
              preparation={preparation}
            />
          )}
          {screen.kind === 'today' && <TodayView services={services} nav={learnNav} />}
          {screen.kind === 'statistics' && (
            <StatisticsView
              key={screen.deck ?? ''}
              services={services}
              back={library}
              deck={screen.deck}
              openStatistics={(deck) => setScreen({ kind: 'statistics', deck })}
              openDeck={(deck) => setScreen({ kind: 'deck', deck })}
              time={() => setScreen({ kind: 'time' })}
              study={(selection) => builder(selection)}
            />
          )}
          {screen.kind === 'usage' && <UsageView services={services} />}
          {screen.kind === 'time' && <StudyTimeView services={services} />}
          {screen.kind === 'learn' && (
            <LearnBrowser
              services={services}
              nav={learnNav}
              testNav={nav}
              plans={plans}
              preparation={preparation}
            />
          )}
          {screen.kind === 'map-course' && (
            <MapCourse
              key={screen.folder ?? ''}
              services={services}
              nav={learnNav}
              initialFolder={screen.folder}
            />
          )}
          {screen.kind === 'course' && (
            <CourseView
              key={screen.path + screen.serial}
              services={services}
              nav={learnNav}
              path={screen.path}
              objective={screen.objective}
            />
          )}
          {screen.kind === 'check' && (
            <CheckView key={screen.path} services={services} nav={learnNav} path={screen.path} />
          )}
          {screen.kind === 'lesson' && (
            <LessonView key={screen.path} services={services} nav={learnNav} path={screen.path} />
          )}
          {screen.kind === 'new-test' && (
            <NewTest
              key={screen.serial}
              services={services}
              nav={nav}
              initialPrompt={screen.prompt}
            />
          )}
          {screen.kind === 'plan' && (
            <PlanView key={screen.folder} services={services} nav={nav} folder={screen.folder} />
          )}
          {screen.kind === 'take' && (
            <TakeTest key={screen.folder} services={services} nav={nav} folder={screen.folder} />
          )}
          {screen.kind === 'results' && (
            <TestResults key={screen.folder} services={services} nav={nav} folder={screen.folder} />
          )}
          {screen.kind === 'review' && (
            <ReviewAnswers
              key={screen.folder + (screen.question ?? '')}
              services={services}
              nav={nav}
              folder={screen.folder}
              initial={screen.question}
            />
          )}
          {screen.kind === 'test-cards' && (
            <SuggestedCards
              key={screen.folder}
              services={services}
              nav={nav}
              folder={screen.folder}
            />
          )}
          {screen.kind === 'study' && (
            <StudyView
              key={screen.serial}
              services={services}
              cards={screen.cards}
              style={screen.style}
              session={screen.session}
              notice={screen.notice}
              exit={screen.session?.preparation ? preparation : library}
              repeat={(cards) =>
                start(
                  cards,
                  screen.style,
                  undefined,
                  undefined,
                  // Skipped cards stay part of the round, outside the daily new-card limit.
                  screen.session?.preparation && {
                    extraNew: true,
                    preparation: screen.session.preparation,
                  },
                )
              }
              practise={practise}
              continueBatch={
                screen.session?.remainingIds?.length
                  ? async () => {
                      const data = services.reviews.getSnapshot();
                      const remaining = new Set(screen.session!.remainingIds);
                      const cards = services.index
                        .getSnapshot()
                        .cards.filter(
                          (card) =>
                            remaining.has(card.id) &&
                            !data.states[card.id]?.paused &&
                            !isBuried(data.states[card.id]) &&
                            (screen.session!.mode !== 'due' ||
                              scheduler.isDue(data.states[card.id], Date.now())),
                        );
                      const ordered = screen.session!.remainingIds!.flatMap((id) =>
                        cards.filter((card) => card.id === id),
                      );
                      await start(ordered, screen.style, undefined, screen.session!.mode, {
                        extraNew: screen.session!.extraNew,
                      });
                    }
                  : undefined
              }
            />
          )}
        </div>
      </main>
    </div>
  );
}
