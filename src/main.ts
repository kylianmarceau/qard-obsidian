import {
  Plugin,
  addIcon,
  Notice,
  MarkdownView,
  TFile,
  type TAbstractFile,
  type Editor,
  type EditorPosition,
} from 'obsidian';
import { QardView, VIEW_TYPE } from './views/QardView';
import { CARD_PANEL_VIEW_TYPE, CardPanelView, type CardTarget } from './views/CardPanelView';
import { VaultIndexer } from './cards/indexer';
import { SourceSyncService, sourceSyncPath } from './cards/source-sync-service';
import { CardImprovementService } from './cards/improvement-service';
import { FlashcardGenerationService } from './cards/generation-service';
import { CardWriter } from './cards/card-writer';
import { ReviewStore, type ProgressFile } from './review/review-store';
import { ProgressBackups } from './review/progress-backups';
import { BackupModal } from './settings/BackupModal';
import { OptimizerModal } from './settings/OptimizerModal';
import { QardSettingsTab } from './settings/SettingsTab';
import { TransferModal, type TransferMode } from './settings/TransferModal';
import { SelectionModal } from './views/SelectionModal';
import { ImportModal } from './views/ImportModal';
import type { QardCard } from './cards/card-types';
import type { Selection } from './review/session';
import { topicKey } from './decks/deck-index';
import { parseCards, locationAtLine, setDeckNaming } from './cards/parser';
import { canReverse, cardAtLine, reversePairEdits } from './cards/source-patch';
import type { StudyAction } from './review/keyboard';
import { TestService } from './tests/test-service';
import { VaultTestStorage } from './tests/vault-storage';
import { aiOffRunner, createRunner, nodeHost, type UsageEvent } from './agents/create-runner';
import { aiOn } from './settings/settings';
import { pythonRunner } from './agents/python';
import { usageKey } from './agents/usage-report';
import { LearnService } from './learn/learn-service';
import { VaultLearnStorage } from './learn/vault-learn-storage';
import { isoDay, objectiveLines } from './learn/mastery';
import { todayDueCards } from './review/today-cards';
import { StudyClock } from './time/study-time';
import { installDevTools } from './debug/dev-tools';
import { JobClock } from './jobs/job-clock';
import { isPdf, studySources } from './vault-access';
import { PdfReader } from './sources/pdf-reader';
import { QARD_OBSIDIAN_ICON } from './icons/qard-icon';
export default class QardPlugin extends Plugin {
  index!: VaultIndexer;
  writer!: CardWriter;
  flashcards!: FlashcardGenerationService;
  sourceSync!: SourceSyncService;
  improvements!: CardImprovementService;
  reviews!: ReviewStore;
  backups!: ProgressBackups;
  private backupWarning = false;
  tests!: TestService;
  learn!: LearnService;
  pdfs!: PdfReader;
  jobs!: JobClock;
  time!: StudyClock;
  private removeDevTools?: () => void;
  private disposed = false;
  private selectionModals = new Set<SelectionModal>();
  private backupModals = new Set<BackupModal>();
  private optimizerModals = new Set<OptimizerModal>();
  async onload() {
    const folder = `${this.app.vault.configDir}/plugins/${this.manifest.id}/study-backups`;
    const adapter = this.app.vault.adapter;
    this.backups = new ProgressBackups({
      list: async () =>
        (await adapter.exists(folder))
          ? (await adapter.list(folder)).files.map((path) => path.split('/').pop()!)
          : [],
      read: (name) => adapter.read(`${folder}/${name}`),
      write: async (name, text) => {
        if (!(await adapter.exists(folder))) {
          await adapter.mkdir(folder);
        }
        await adapter.write(`${folder}/${name}`, text);
      },
      remove: (name) => adapter.remove(`${folder}/${name}`),
    });
    // Sync can replace data.json at any time; its size and modification time reveal a copy from another device.
    const dataFile = `${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/data.json`;
    let seen: string | undefined;
    const fingerprint = async () => {
      const stat = await adapter.stat(dataFile).catch(() => null);
      return stat ? `${stat.mtime}:${stat.size}` : 'missing';
    };
    const progressFile: ProgressFile = {
      read: () => this.loadData(),
      changed: async () => (await fingerprint()) !== seen,
      acknowledge: async () => {
        seen = await fingerprint();
      },
    };
    // Local storage stays on this device, so each device keeps its own study-time and usage totals.
    const device = deviceId();
    this.reviews = new ReviewStore(
      async (data) => {
        await this.saveData(data);
        seen = await fingerprint();
        await this.backups.capture(data).catch(() => this.warnBackup());
      },
      progressFile,
      device,
    );
    try {
      this.reviews.load(await this.loadData());
      await progressFile.acknowledge();
    } catch {
      new Notice('Could not load review data. Reload the plugin before reviewing.');
      throw new Error('Unable to load Qard review metadata');
    }
    await this.backups.capture(this.reviews.getSnapshot(), true).catch(() => this.warnBackup());
    this.initializeServices();
    this.registerWorkspace();
    this.registerCommands();
    this.addSettingTab(new QardSettingsTab(this));
    this.app.workspace.onLayoutReady(() => this.startBackgroundWork());
  }
  /** Obsidian calls this when sync replaces data.json; merge it instead of overwriting it on the next save. */
  async onExternalSettingsChange() {
    if (this.disposed || !this.reviews) {
      return;
    }
    await this.reviews.syncExternal().catch(() => {
      new Notice(
        'Qard could not merge study progress from another device. Your progress here is kept; it will merge on the next save.',
      );
    });
  }
  private warnBackup() {
    if (!this.backupWarning) {
      this.backupWarning = true;
      new Notice(
        'Study progress is saved, but Qard could not create a backup. Check vault storage and try back up now in settings.',
      );
    }
  }
  openOptimizer() {
    const modal = new OptimizerModal(this);
    this.optimizerModals.add(modal);
    const close = modal.onClose.bind(modal);
    modal.onClose = () => {
      close();
      this.optimizerModals.delete(modal);
    };
    modal.open();
  }
  openBackups() {
    const modal = new BackupModal(this);
    this.backupModals.add(modal);
    const close = modal.onClose.bind(modal);
    modal.onClose = () => {
      close();
      this.backupModals.delete(modal);
    };
    modal.open();
  }

  private initializeServices() {
    this.index = new VaultIndexer(this.app, this);
    this.writer = new CardWriter(this.app, this.index);
    // PDFs are read as text wherever notes are AI sources; one reader keeps their text cached.
    this.pdfs = new PdfReader(this.app);
    const settings = () => this.reviews.getSnapshot().settings;
    // Deck names from folders change how every note is read, so the whole index follows the setting.
    let naming = settings().deckNaming;
    setDeckNaming(naming);
    this.register(
      this.reviews.subscribe(() => {
        const next = settings().deckNaming;
        if (next !== naming) {
          naming = next;
          setDeckNaming(next);
          void this.index.reindex();
        }
      }),
    );
    // Every run's tokens are added to per-day totals by feature, role, connection and model.
    const record = (e: UsageEvent) =>
      void this.reviews
        .recordUsage(isoDay(Date.now()), usageKey(e.purpose, e.role, e.provider, e.model), e.usage)
        .catch(() => {});
    // One gate for every AI call: each job asks for its runner when it starts.
    const runner = (role: Parameters<typeof createRunner>[2]) =>
      aiOn(settings())
        ? createRunner(this.app, settings(), role, record, this.pdfs)
        : aiOffRunner();
    const links = {
      get: (id: string) => this.reviews.getSnapshot().links[id],
      set: (id: string, link: { mastery: string; objective: string; lapses: number }) =>
        this.reviews.link(id, link),
    };
    // Today counts only cards already in review; brand-new cards are studied on purpose, not scheduled.
    const dueCards = () =>
      todayDueCards(this.index.getSnapshot().cards, this.reviews.getSnapshot().states).length;
    this.jobs = new JobClock(
      () => this.reviews.getSnapshot().timings,
      (key, ms) => this.reviews.recordTiming(key, ms),
      () => settings().agents.roles,
    );
    const timing = (kind: string, ms: number) => this.jobs.record(kind, ms);
    const files = new VaultTestStorage(this.app);
    this.sourceSync = new SourceSyncService(
      {
        read: (path) => (isPdf(path) ? this.pdfs.read(path) : files.read(path)),
        write: (path, text) => files.write(path, text),
        modified: (path) => files.modified(path),
      },
      sourceSyncPath('Qard'),
      () => this.index.getSnapshot().cards,
      this.writer,
      (id) => this.reviews.requireContentCheck(id),
      () => runner('writer'),
    );
    const captureSources = (paths: string[], unchangedSince?: number) =>
      this.sourceSync.capture(paths, unchangedSince);
    this.writer.trackSources = async (id, paths, versions) => {
      const saved = versions?.filter((s) => paths.includes(s.path)) ?? [];
      const missing = paths.filter((p) => !saved.some((s) => s.path === p));
      await this.sourceSync.track(id, [...saved, ...(await captureSources(missing))]);
    };
    void this.sourceSync.load();
    this.improvements = new CardImprovementService(
      new VaultTestStorage(this.app),
      () => this.index.getSnapshot().cards,
      this.writer,
      this.reviews,
      this.sourceSync,
      () => runner('writer'),
    );
    void this.improvements.load();
    // Study time counts while a Qard view is in front, Obsidian has focus, and you've been active recently.
    this.time = new StudyClock(
      () => Date.now(),
      () => {
        const view = this.app.workspace.getActiveViewOfType(QardView);
        return view && !activeDocument.hidden && activeDocument.hasFocus() ? view : undefined;
      },
      (log) => this.reviews.recordStudy(log, isoDay(Date.now())),
    );
    for (const event of ['keydown', 'pointerdown', 'pointermove', 'wheel'] as const) {
      this.registerDomEvent(window, event, () => this.time.input(), { passive: true });
    }
    this.registerInterval(window.setInterval(() => this.time.tick(), 5000));
    this.registerInterval(window.setInterval(() => void this.time.flush().catch(() => {}), 60_000));
    this.flashcards = new FlashcardGenerationService(
      new VaultTestStorage(this.app),
      () => settings().cardFolder,
      () => studySources(this.app, [settings().tests.folder]).map((f) => f.path),
      () => runner('writer'),
      this.writer,
      (message) => new Notice(message, 8000),
      timing,
      () =>
        this.index
          .getSnapshot()
          .decks.map((d) => ({ name: d.name, topics: d.topics.map((t) => t.name) })),
      captureSources,
    );
    void this.flashcards.load();
    this.learn = new LearnService(
      new VaultLearnStorage(this.app, (path) => this.pdfs.read(path)),
      settings,
      runner,
      links,
      dueCards,
      undefined,
      (message) => new Notice(message, 8000),
      timing,
      captureSources,
      (() => {
        const host = nodeHost();
        return host && pythonRunner(host);
      })(),
    );
    this.tests = new TestService(
      new VaultTestStorage(this.app),
      () => settings().tests,
      runner,
      undefined,
      {
        objectives: async (paths) => {
          const m = await this.learn.courseFor(paths);
          return m && { mastery: m.path, lines: objectiveLines(m) };
        },
        record: (test, attempt) => this.learn.recordTest(test, attempt),
      },
      (message) => new Notice(message, 8000),
      timing,
      captureSources,
    );
  }

  private registerWorkspace() {
    addIcon('qard', QARD_OBSIDIAN_ICON);
    this.registerView(VIEW_TYPE, (leaf) => new QardView(leaf, this));
    this.registerView(CARD_PANEL_VIEW_TYPE, (leaf) => new CardPanelView(leaf, this));
    this.addRibbonIcon('qard', 'Open study workspace', () => {
      void this.open().catch((e) => new Notice(String(e)));
    });
  }

  private registerCommands() {
    this.addCommand({ id: 'open', name: 'Open study workspace', callback: () => this.open() });
    this.aiCommand('new-practice-test', 'New practice test', () => this.show('new-test'));
    this.aiCommand('open-practice-tests', 'Open practice tests', () => this.show('tests'));
    this.addCommand({ id: 'open-today', name: 'Open today', callback: () => this.show('today') });
    this.aiCommand('open-learn', 'Open courses', () => this.show('learn'));
    this.addCommand({
      id: 'open-library',
      name: 'Open decks',
      callback: () => this.show('library'),
    });
    this.addCommand({
      id: 'open-plans',
      name: 'Open exam plans',
      callback: () => this.show('exams'),
    });
    this.addCommand({
      id: 'open-preparation',
      name: 'Open preparation',
      callback: () => this.show('preparation'),
    });
    this.aiCommand('generate-cards', 'Generate flashcards with AI', () =>
      this.show('generate-cards'),
    );
    this.addCommand({
      id: 'source-updates',
      name: 'Review source updates',
      callback: () => this.show('source-updates'),
    });
    this.addCommand({
      id: 'open-statistics',
      name: 'Show study statistics',
      callback: () => this.show('statistics'),
    });
    this.aiCommand('open-usage', 'Show token usage', () => this.show('usage'));
    this.removeDevTools = installDevTools(this, (command) => this.addCommand(command));
    this.addCommand({
      id: 'open-study-time',
      name: 'Show study time',
      callback: () => this.show('time'),
    });
    this.addCommand({
      id: 'teach-this-note',
      name: 'Teach me this note',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!this.ai() || !file || (file.extension !== 'md' && !isPdf(file.path))) {
          return false;
        }
        if (!checking) {
          void this.teach(file);
        }
        return true;
      },
    });
    this.addCommand({
      id: 'study-selected-decks',
      name: 'Study selected deck(s)',
      callback: () => this.openBuilder({ decks: [], topics: [], cards: [] }),
    });
    for (const scope of ['deck', 'topic', 'note'] as const) {
      this.addCommand({
        id: `study-this-${scope}`,
        name: `Study this ${scope}`,
        checkCallback: (checking) => {
          const view = this.app.workspace.getActiveViewOfType(MarkdownView);
          if (!view?.file) {
            return false;
          }
          const cards = this.index
            .getSnapshot()
            .cards.filter((c) => c.sourceFile === view.file!.path);
          if (!cards.length) {
            return false;
          }
          if (!checking) {
            const line = view.editor?.getCursor().line ?? 0;
            const { deck, topic } = locationAtLine(view.editor.getValue(), view.file.path, line);
            const selection =
              scope === 'deck'
                ? { decks: [deck], topics: [], cards: [] }
                : scope === 'topic'
                  ? { decks: [], topics: [topicKey(deck, topic)], cards: [] }
                  : { decks: [], topics: [], cards: cards.map((c) => c.id) };
            void this.openBuilder(selection);
          }
          return true;
        },
      });
    }
    this.addCommand({
      id: 'create-card-from-selection',
      name: 'Create card from selection',
      editorCheckCallback: (checking, editor, view) => {
        const selection = editor.getSelection();
        if (!view.file || !selection.trim()) {
          return false;
        }
        if (!checking) {
          const file = view.file,
            source = editor.getValue();
          const line = editor.getCursor('from').line;
          const { deck, topic } = locationAtLine(source, file.path, line);
          const modal = new SelectionModal(this, {
            sourceFile: file.path,
            back: selection,
            deck,
            topic,
          });
          this.selectionModals.add(modal);
          const close = modal.onClose.bind(modal);
          modal.onClose = () => {
            close();
            this.selectionModals.delete(modal);
          };
          modal.open();
        }
        return true;
      },
    });
    // Study commands run in the card session of the Qard tab in front, so they can share a hotkey with notes.
    for (const [action, id, name] of STUDY_COMMANDS) {
      this.addCommand({
        id,
        name,
        checkCallback: (checking) =>
          this.app.workspace.getActiveViewOfType(QardView)?.studyCommand(action, checking) ?? false,
      });
    }
    this.addCommand({
      id: 'new-card',
      name: 'New card',
      callback: () => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file;
        // From a note with cards, the card joins that note under the topic at the cursor.
        const target =
          file && this.index.getSnapshot().cards.some((c) => c.sourceFile === file.path)
            ? {
                ...locationAtLine(view.editor.getValue(), file.path, view.editor.getCursor().line),
                sourceFile: file.path,
              }
            : undefined;
        void this.openCardPanel(target).catch((e) => new Notice(String(e)));
      },
    });
    this.addCommand({
      id: 'insert-card',
      name: 'Insert card',
      editorCallback: (editor, view) => insertCard(editor, view.file?.path ?? ''),
    });
    this.addCommand({
      id: 'reverse-card-at-cursor',
      name: 'Make card at cursor reversed',
      editorCheckCallback: (checking, editor, view) => {
        const path = view.file?.path ?? '';
        const source = editor.getValue();
        const card = cardAtLine(source, parseCards(source, path).cards, editor.getCursor().line);
        if (!card || !canReverse(card)) {
          return false;
        }
        if (!checking) {
          const edits = reversePairEdits(source, card, {
            reverseId: crypto.randomUUID(),
            group: crypto.randomUUID(),
            id: card.stable ? undefined : crypto.randomUUID(),
          });
          // One transaction, so a single undo removes the whole pair.
          editor.transaction({
            changes: edits.map((edit) => ({ from: editor.offsetToPos(edit.at), text: edit.text })),
          });
        }
        return true;
      },
    });
    this.addCommand({
      id: 'import-spaced-repetition',
      name: 'Import from Spaced Repetition',
      callback: () => this.openImport(),
    });
  }

  private startBackgroundWork() {
    if (this.disposed) {
      return;
    }
    let sourceTimer: number | undefined;
    const scanSources = () => {
      window.clearTimeout(sourceTimer);
      sourceTimer = window.setTimeout(() => {
        void this.sourceSync.refresh();
      }, 350);
    };
    // Sync can replace the links file; merge it so links made here and on other devices both stay.
    const linksFile = sourceSyncPath('Qard');
    let linksTimer: number | undefined;
    const syncLinks = () => {
      window.clearTimeout(linksTimer);
      linksTimer = window.setTimeout(() => {
        void this.sourceSync.syncExternal().catch(() => {});
      }, 350);
    };
    const changed = (file: TAbstractFile) => {
      if (!(file instanceof TFile)) {
        return;
      }
      if (file.path === linksFile) {
        syncLinks();
      } else if (file.extension === 'md' || isPdf(file.path)) {
        scanSources();
      }
    };
    this.registerEvent(this.app.vault.on('modify', changed));
    this.registerEvent(this.app.vault.on('create', changed));
    this.registerEvent(this.app.vault.on('delete', () => scanSources()));
    this.registerEvent(
      this.app.vault.on('rename', (file, oldPath) => {
        void this.sourceSync.rename(oldPath, file.path).catch(() => scanSources());
      }),
    );
    const offSourceIndex = this.index.subscribe(scanSources);
    this.register(() => {
      window.clearTimeout(sourceTimer);
      window.clearTimeout(linksTimer);
      offSourceIndex();
    });
    // Links read before every file was listed are checked again against the file itself.
    syncLinks();
    void this.index
      .start()
      .then(() => this.sourceSync.refresh())
      .catch(() => new Notice('Qard could not index the vault. Reload the plugin to retry.'));
    // Pick up background work that a reload of Obsidian or Qard interrupted.
    const resume = () => {
      void this.learn.resumeBackground().catch(() => {});
      void this.tests.resume().catch(() => {});
    };
    let ai = aiOn(this.reviews.getSnapshot().settings);
    if (ai) {
      resume();
    }
    // Turning AI off stops its jobs; they can be tried again once it's back on.
    this.register(
      this.reviews.subscribe(() => {
        const next = aiOn(this.reviews.getSnapshot().settings);
        if (next === ai) {
          return;
        }
        ai = next;
        if (next) {
          resume();
        } else {
          this.tests.cancelAll();
          this.learn.cancelAll();
          this.flashcards.cancel();
          this.improvements.cancelAll();
          this.sourceSync.cancelAll();
        }
      }),
    );
  }

  async open() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    if (!(leaf.view instanceof QardView)) {
      throw new Error('Qard workspace could not be opened.');
    }
    return leaf.view;
  }
  openImport() {
    new ImportModal(this).open();
  }
  openTransfer(mode: TransferMode) {
    new TransferModal(this, mode).open();
  }
  private ai() {
    return aiOn(this.reviews.getSnapshot().settings);
  }
  /** AI commands leave the command palette, and hotkeys stop working, while AI features are off. */
  private aiCommand(id: string, name: string, run: () => unknown) {
    this.addCommand({
      id,
      name,
      checkCallback: (checking) => {
        if (!this.ai()) {
          return false;
        }
        if (!checking) {
          void Promise.resolve(run()).catch((e) => new Notice(String(e)));
        }
        return true;
      },
    });
  }
  /** Open the New card panel in the right sidebar, or bring it forward. */
  async openCardPanel(target?: CardTarget) {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(CARD_PANEL_VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf('split');
      await leaf.setViewState({ type: CARD_PANEL_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    if (target && leaf.view instanceof CardPanelView) {
      leaf.view.prefill(target);
    }
  }
  async show(
    kind:
      | 'library'
      | 'exams'
      | 'preparation'
      | 'generate-cards'
      | 'tests'
      | 'new-test'
      | 'today'
      | 'learn'
      | 'usage'
      | 'statistics'
      | 'source-updates'
      | 'time',
  ) {
    const view = await this.open();
    view.show({ serial: Date.now(), kind });
  }
  async teach(file: TFile) {
    const path = await this.learn.startLesson({ topic: file.basename, notes: [file.path] });
    const view = await this.open();
    view.show({ serial: Date.now(), kind: 'lesson', path });
  }
  async openBuilder(selection: Selection) {
    const view = await this.open();
    view.show({ serial: Date.now(), kind: 'builder', selection });
  }
  async openSource(card: QardCard) {
    const file = this.app.vault.getAbstractFileByPath(card.sourceFile);
    if (!(file instanceof TFile)) {
      throw new Error('Source note no longer exists. Reopen the card from the library.');
    }
    const fresh =
      parseCards(await this.app.vault.read(file), file.path).cards.find((c) => c.id === card.id) ||
      card;
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.openFile(file, { eState: { line: fresh.sourcePosition.line } });
    if (leaf.view instanceof MarkdownView) {
      leaf.view.editor.setCursor({ line: fresh.sourcePosition.line, ch: 0 });
      leaf.view.editor.scrollIntoView(
        {
          from: { line: fresh.sourcePosition.line, ch: 0 },
          to: { line: fresh.sourcePosition.line + 1, ch: 0 },
        },
        true,
      );
    }
  }
  onunload() {
    this.disposed = true;
    this.selectionModals.forEach((modal) => modal.close());
    this.selectionModals.clear();
    this.backupModals.forEach((modal) => modal.close());
    this.backupModals.clear();
    this.optimizerModals.forEach((modal) => modal.close());
    this.optimizerModals.clear();
    this.app.workspace.getLeavesOfType(CARD_PANEL_VIEW_TYPE).forEach((leaf) => {
      if (leaf.view instanceof CardPanelView) {
        leaf.view.release();
      }
    });
    this.app.workspace.getLeavesOfType(VIEW_TYPE).forEach((leaf) => {
      if (leaf.view instanceof QardView) {
        leaf.view.release();
      }
    });
    this.sourceSync?.dispose();
    this.improvements?.dispose();
    void this.time?.flush().catch(() => {});
    this.removeDevTools?.();
    this.flashcards?.dispose();
    this.index?.dispose();
    this.tests?.dispose();
    this.learn?.dispose();
    this.reviews?.dispose();
  }
}

const STUDY_COMMANDS: [StudyAction, string, string][] = [
  ['reveal', 'study-reveal', 'Show or hide answer'],
  ['again', 'study-again', 'Rate Again'],
  ['hard', 'study-hard', 'Rate Hard'],
  ['good', 'study-good', 'Rate Good'],
  ['easy', 'study-easy', 'Rate Easy'],
  ['undo', 'study-undo', 'Undo last rating'],
  ['skip', 'study-skip', 'Skip card'],
  ['pause', 'study-pause', 'Pause card'],
  ['edit', 'study-edit', 'Edit card'],
  ['focus', 'study-focus', 'Toggle focus mode'],
  ['leave', 'study-leave', 'Leave study session'],
];
/** A card template after the card at the cursor, or at the cursor, with "Question" selected. */
export function insertCard(editor: Editor, path: string) {
  const source = editor.getValue();
  const cursor = editor.getCursor();
  const around = cardAtLine(source, parseCards(source, path).cards, cursor.line);
  let at: EditorPosition, before: string;
  if (around) {
    at = editor.offsetToPos(around.sourcePosition.end);
    before = /[\r\n]$/.test(around.sourceText) ? '\n' : '\n\n';
  } else if (editor.getLine(cursor.line).trim()) {
    at = { line: cursor.line, ch: editor.getLine(cursor.line).length };
    before = '\n\n';
  } else {
    at = { line: cursor.line, ch: 0 };
    before = cursor.line > 0 && editor.getLine(cursor.line - 1).trim() ? '\n' : '';
  }
  // Keep a blank line between the new callout and any text after it.
  const rest = source.slice(editor.posToOffset(at));
  const after = !rest
    ? ''
    : /^\r?\n/.test(rest)
      ? /^\r?\n[ \t]*(?:\r?\n|$)/.test(rest)
        ? ''
        : '\n'
      : '\n\n';
  editor.replaceRange(`${before}> [!qard]- Question\n> Answer${after}`, at);
  const line = at.line + before.length;
  editor.setSelection({ line, ch: 11 }, { line, ch: 19 });
}
/** A stable random ID for this device; browser storage is never synced with the vault. */
function deviceId(): string {
  const key = 'qard-device-id';
  try {
    const stored = window.localStorage.getItem(key);
    if (stored) {
      return stored;
    }
    const id = crypto.randomUUID();
    window.localStorage.setItem(key, id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}
