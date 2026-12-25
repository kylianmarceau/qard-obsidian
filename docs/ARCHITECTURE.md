# Architecture

Qard is an Obsidian plugin with a React component tree rendered through Preact compatibility modules. It runs in an `ItemView`; navigation is local state, and Markdown renders through Obsidian. The plugin has no website server or iframe. Styles are scoped to Qard classes and use Obsidian theme variables.

## Module map

| Area | Responsibility |
| --- | --- |
| `src/main.ts` | Composition root: construct services, register views and commands, start indexing after layout readiness, and dispose resources. |
| `src/views/` | Obsidian view adapters, workspace screen selection, and service injection. `navigation.ts` defines navigation requests; `services.ts` defines the UI service boundary. |
| `src/components/` | User interaction and presentation. Shared library navigation lives in `library/`; answer rendering and feedback live in `common/`. Learning screens each have their own module. |
| `src/cards/` | Parse and index Markdown cards, perform atomic edits, generate drafts, and track source changes. |
| `src/decks/` | Aggregate cards into decks and topics. |
| `src/review/` | Review metadata, scheduling, study selection, resumable sessions, keyboard rules, and statistics. |
| `src/tests/` | Practice-test contracts, schemas, prompts, annotation matching, job orchestration, and the vault storage adapter. |
| `src/learn/` | Course mastery, graph layout, learning evidence, lesson transcripts, note edits, schemas, job orchestration, and the vault storage adapter. |
| `src/preparation/` | Preparation groups, rating points, group levels, the next round to study, and the projection from recent pace. |
| `src/exams/` | Exam-plan selection, coverage, study-day calculations, and calendar dates. |
| `src/agents/` | Provider selection, response validation, usage accounting, cancellation guards, and optional vault tools. |
| `src/audio/` | In-memory recording and voice-answer interaction. |
| `src/jobs/` | Job timing estimates. |
| `src/settings/`, `src/migration/` | Settings UI and the explicit Spaced Repetition import. |
| `src/vault-access.ts` | Shared filtering of ordinary Markdown notes, PDF sources and folders. |
| `src/sources/` | PDF sources: page-marked text from Obsidian's PDF.js (`pdf-text.ts`, pure apart from the injected library) and a reader cached by file version (`pdf-reader.ts`). |

Domain files contain deterministic calculations where possible. Obsidian adapters handle vault access and lifecycle ownership. Components subscribe to service snapshots and call service operations; they do not duplicate persistence rules. Contracts use type-only imports so a component can describe a service without loading its implementation.

Learning and practice-test services retain their stateful orchestration: job controllers, subscriptions, save ordering, recovery, and deletion belong together. Graph placement, scoring evidence, transcript formatting, and note-section insertion are separate pure modules. Their extraction does not change the service APIs or persisted formats.

## Startup and ownership

`QardPlugin.onload()` loads review data, initializes services, registers the workspace and commands, adds settings, and schedules background work for layout readiness. That order matters: indexing and interrupted jobs must see initialized settings and storage. Unloading releases views, closes owned selection modals, disposes services, and cancels registered listeners and timers.

The view supplies services to the component tree. Screen state belongs to `QardApp`; domain job state belongs to the corresponding service. UI subscriptions return cleanup functions. Desktop CLI runners load Node APIs lazily, keeping desktop-only dependencies out of mobile startup.

## Persistence

- Markdown callouts are canonical flashcard content. Stable IDs link them to review history; indexing alone does not add IDs or edit notes.
- `data.json` stores settings, review states and events, card/mastery links, saved sessions, exam plans, preparations, timing estimates, and usage totals. `ReviewStore` serializes saves and publishes successful snapshots.
- Practice-test folders hold requests, plans, tests, and attempts. `TestService` coordinates their jobs and writes through `TestStorage`.
- Course mastery lives in Markdown. Learning JSON records retain lesson/check state and resumable course jobs; completed lessons also produce Markdown transcripts. `LearnService` writes through `LearnStorage`.
- `review/merge-progress.ts` merges a `data.json` that sync replaced. A copy can be older than the last local save, so absence never means deletion: ratings merge as a set keyed by card, time and rating; undo, finished sessions, deleted exams and deleted preparations leave capped tombstones; preparations carry `updatedAt`, so the latest edit wins and a preparation restored after its deletion stays; card markers carry `flagsAt` and settings carry `settingsAt` for last-writer-wins; study time and usage are per-device grow-only totals keyed by a browser-local device ID. `ReviewStore` merges before every save when the file's size or modification time changed, and on `onExternalSettingsChange`, writing back only when the merged copy differs.
- Source provenance and update journals let an interrupted card update finish without silently losing its review flag.

Write queues remain specific to their owners. Review metadata, per-file lesson/check writes, test attempts, and source-update journals have different recovery requirements; they are not interchangeable generic persistence tasks.

## Invariants for changes

`review/pacing.ts` selects bounded batches without changing schedules and counts distinct introductions from history using local calendar days. Daily allowances are checked again inside the serialized rating transaction. Batch remainder IDs, selection mode and the explicit new-card override live with saved sessions; cram and exam queues bypass pacing. Typed recall is component-local scratch state.

Basic reverse pairs use reciprocal Markdown IDs and a shared sibling group. Source patches validate and replace both directions in one `Vault.process` operation; deletion unlinks the surviving direction. Independent review metadata remains keyed by each stable ID. `addReverseInSource` only adds comment lines above an existing card and its opposite after it, so the original callout stays byte-for-byte intact.

New cards join existing notes. `cards/card-target.ts` ranks candidate notes (one already holding the topic, then deck notes) without touching the vault, and `insertIntoTopic` in `cards/source-patch.ts` places markup after the topic's last card or at the end of its heading section, using the parser's own topic events so fences, comments and setext headings follow indexing rules. Every write is reparsed and verified before it is saved.

AI features have one switch, `aiEnabled`. Services stay constructed; the runner factory in `main.ts` returns a runner that refuses every request while it is off, AI commands use `checkCallback`, and views hide AI entry points at render time. Study keys and Obsidian commands share one route: `StudyView` registers a `command(action, checking)` function through `QardServices.setStudyCommands`, which the keyboard handler and `QardView.studyCommand` both call.

`review/progress-backups.ts` stores immutable checksummed study metadata through the vault adapter, excludes preferences and credentials, serializes capture/rotation, and verifies a new file before removing old copies. Main saves live plugin data first; backup failures never roll back a durable review. Restoration validates the snapshot, preserves current settings/usage, checks that progress has not changed since the safety copy, and publishes only after persistence succeeds.

Keep stable card identities, surrounding note bytes, and existing file formats intact. Reparse inside `Vault.process` before editing a card or note. Reject conflicting edits rather than replacing user changes. Save a review before advancing a study session, and preserve retry state after a failed write.

Validate provider replies before using them. Cancellation guards check before a run and after its reply, so a provider that cannot abort does not apply a cancelled result. Existing prompts, schemas, retry behavior, and source snapshots are part of the feature contract.

Keep calendar arithmetic in the exam domain and scheduling in the review domain. Exam coverage and daily targets do not reschedule FSRS due dates. Cram navigation does not record review events.

See [contribution instructions](../CONTRIBUTING.md) for checks and [the refactor audit](REFACTOR_AUDIT.md) for preservation evidence.

## Markdown design

The proposed `[!qard]- Question` callout is the default. Callout titles cannot naturally contain multiple Markdown blocks. An optional quoted HTML comment `<!-- qard-answer -->` splits rich multiline front content from the back. It is ignored inside code fences, adds no proprietary DSL, and is unnecessary for normal cards. ID comments immediately above callouts are stable UUIDs. Unidentified cards are readable without mutations. IDs are added only to selected cards before study, or when explicitly editing; duplicate IDs block stateful actions instead of merging histories.

Writes reparse the current file inside Vault.process, locate by stable ID or an unambiguous original fingerprint, and refuse conflicting card edits. They preserve all surrounding bytes and line endings. Markdown is the only canonical content; saved plugin data contains settings, states and rating history only.

Flashcard generation uses the same prompt composer styling and folder expansion as New test. Names are optional on requests; the writer suggests a destination using the current deck index when needed. The destination is stored separately from the request and can be edited during draft review. It is persisted and locked before the first save attempt, including failures after a note write, so retries cannot create a second note by changing the deck name. Older drafts with explicit deck/topic names in the request remain readable. Folder selections expand to a deduplicated, filtered Markdown-path snapshot at Start; retries retain that snapshot. Both reply schemas map to the existing flashcard usage category.

## Source consistency and cram sessions

`cards/source-sync-service.ts` records provenance by stable card ID, compares note versions locally, validates Writer suggestions and journals approved updates before editing. `Source links.json` deduplicates baseline note versions across cards; applying journals allow a saved card edit and its pending review flag to finish after an interrupted write. Source links are registered before card creation so a metadata failure cannot leave a successfully generated card silently untracked. Current source snapshots are verified again before an edit; handwritten edits are protected by the existing atomic card writer. When a card lives in its source note, comparison excludes that derived card itself but retains other cards and prose. A PDF source is compared as its extracted text, one `[Page N]` marker line per page, so an appended page leaves earlier lines unchanged; PDFs are never searched for cards.

Generation snapshots travel with AI drafts, practice tests and lessons, then into generated card creation. A draft saves each source's snapshot once at batch level and restores it to every card on load; drafts with a copy on each card still load. A source inferred by a test or flashcard writer is captured after generation only if its vault modification time shows it did not change during that run. Source-update calls include the relevant old and new notes directly and disable vault tools. They appear under Updating flashcards in Usage. Tests and lesson transcripts remain historical records.

`SessionStyle` is separate from `StudyMode`: normal/cram controls the interaction, while all/due/new/difficult controls selection. Cram never calls the card writer to assign identities or the review store to record events. It uses synchronous navigation guards to avoid skipping a question on rapid input, with the same typing, recording, confirmation, active-view and focus protections as normal study.

## Custom AI connections

`local-models.ts` probes Ollama, LM Studio and oMLX's standard loopback model-list endpoints (ports 11434, 1234 and 8000), in parallel with a three-second deadline and no saved credentials. `LocalModelModal` owns discovery, model choice, a cancellable three-minute synthetic compatibility check and saving the selected connection. Its explicit role toggle can select the shared model for all AI roles; failed checks do not save settings. Manual connection controls remain available behind Advanced settings. Closing settings closes the setup window and cancels pending checks.

`custom-connection.ts` validates and normalizes the configured API base address and stores only server/model metadata. Authentication lives in Obsidian's secret storage. `CustomRunner` shares the chat-completion tool loop with OpenRouter, while omitting OpenRouter-specific attribution, billing and reasoning fields. Tool-free requests fall back from schema output to JSON mode and then prompt-only formatting on schema rejection. Custom requests with note tools omit response_format from the outset: a final-answer grammar can suppress native tool calls even when the server replies with HTTP 200. The schema remains in the prompt, and reply parsing and feature-level validation remain authoritative. Tools remain read-only and retain the configured tests-folder and hidden-note exclusions. Roles use a shared server with a default model and optional per-role overrides. The connection check uses a synthetic note and a fresh code to verify an actual tool round trip without touching the vault.
