# Qard for Obsidian

<a href="https://buymeacoffee.com/kylianmarceau"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy me a coffee" width="350" height="80"></a>

**Your learning, in focus.** Flashcards, practice tests and guided learning from your Obsidian notes.

- **Decks:** write Markdown flashcards or let AI draft them from your notes and PDFs. AI chooses how many cards the material needs; review and edit before adding. Study by deck or topic with FSRS spaced repetition, or use Cram mode to reveal and advance without ratings. Generated cards track their source notes; review suggested edits when the material changes.
- **Import and export:** from Qard settings, preview CSV/TSV and Anki `.apkg` imports, keep supported Anki media and review data, or export a deck to CSV/TSV or an Anki `.apkg` with media and review progress. Migrate Spaced Repetition cards, including standard clozes.
- **Plans:** set up an exam in three steps, track coverage across selected decks/topics, launch practice tests, and see exams and revision in a monthly calendar.
- **Card formats:** select text to create numbered cloze blanks, or draw image masks to recall diagram labels. Each variant has its own review history and works with normal or cram study.
- **Review controls:** edit without leaving your session, flag cards that need fixing, undo the last rating, skip, or pause. Related cloze and image variants are separated until tomorrow; cram includes every variant.
- **Nested decks:** name a deck `Biology::Cells`, or name decks after folders, to group decks under parents and study a whole branch. Set target retention and a daily new-card limit per deck.
- **Card repair:** find flagged and often-forgotten cards with the Needs fixing filter. Repeated failures across five study days suggest editing or pausing a card; Mark fixed starts a new repair window without deleting history.
- **Manage cards together:** search questions and answers, then select cards or whole topics to move, pause, resume or flag for repair. Moves keep source notes, attachments and review history.
- **Improve a card:** use AI to clarify a card, shorten its answer, or split a basic card into smaller ones. Review and edit the draft before applying it. Wording edits keep history and scheduling; splits add fresh cards and pause the original with its history preserved.
- **Saved sessions:** leave normal or cram study midway and resume the same card order and position after reopening Qard.
- **Study at your pace:** optionally limit new cards per day and finish reviews in smaller batches, with Continue at the end. Enable typed answers in settings (off by default), or create linked reverse pairs with separate schedules.
- **Progress backups:** automatic rotating local copies protect review history, schedules, saved sessions, exam plans and preparations. Preview a dated backup before restoring it from Qard settings.
- **Learning reviews:** in normal study sessions with FSRS, only cards rated Again return when their scheduled interval arrives. Hard, Good and Easy finish the card for the current session while preserving their FSRS schedules. Progress counts completed cards separately from learning repeats. Wait for the next card, save and leave, or finish the session with your reviews preserved.
- **Personal scheduling:** once you have 400 ratings, fit FSRS to your own memory on your device, compare it with the defaults, and apply or reset it.
- **Statistics:** see your yearly study heatmap, streaks, recall rate, card difficulty, FSRS memory estimates and upcoming reviews, with a breakdown by deck.
- **Tests:** generate a practice test from notes, PDFs, flashcards or a whole course folder. Answer, get feedback and turn missed points into cards.
- **Learn:** map a course into connected topics, follow guided lessons and check what you remember. Ask the Illustrator to draw reusable lesson diagrams and plots. Track your progress and what to study next.
- **Study time:** see daily time by activity and course. Qard tracks active study locally and excludes idle periods.

## Qard in action

Review cards with a focused study screen and keyboard shortcuts you can change.

![Studying a flashcard in Qard](https://raw.githubusercontent.com/kylianmarceau/qard-obsidian/main/docs/images/study.jpg)

See how course topics connect and choose what to learn next.

![A course topic map in Qard](https://raw.githubusercontent.com/kylianmarceau/qard-obsidian/main/docs/images/course-map.jpg)

*Screenshots use sample study material.*

## Get started

1. In **Settings → Community plugins → Browse**, search for **Qard**, install it and enable it.
2. Click the Qard ribbon icon or run **Qard: Open study workspace**.
3. Choose **New card** to write a card, or set up an AI connection and choose **Generate with AI** inside a deck or on the New card page. To write cards while reading a note, run **Qard: New card**: the editor opens in the sidebar and keeps your deck and topic between cards.

Requires Obsidian 1.7.2 or newer. Qard adds no sample decks; your cards stay in ordinary Markdown notes.

For AI features, open **Settings → Qard → AI connections**, connect Claude Code, Codex, the Anthropic API, OpenRouter or a **Custom AI** server, then choose your models under **AI roles**. Custom connections support local models through Ollama, LM Studio or oMLX, with an optional key and a connection test. Claude Code and Codex require desktop Obsidian; API connections also work on mobile when their server is reachable.

For **oMLX**, start its server and download a chat model, then choose **Connect local model** in Qard. Qard checks `http://localhost:8000/v1` by default. If your server uses another port or requires a key, use **Show advanced** to enter its address and **Custom AI API key**, refresh models and test the connection. Qard connects directly to oMLX; it can use the same server as Claude Code and OpenCode. Choose a model that passes Qard's JSON and note-tool checks. See the [oMLX documentation](https://github.com/jundot/omlx#quickstart).

## Your notes and privacy

Manual flashcard study works without AI or a network connection. Turn off **Settings → Qard → AI features** to remove every AI feature from Qard. AI features let your chosen provider read relevant vault notes and the text of PDFs you choose. Qard checks its replies and saves accepted content; cards and study progress stay in your vault. API keys use Obsidian’s secure storage (requires Obsidian 1.11.4+).

Qard discovers flashcards and source notes across ordinary Markdown files, skipping hidden notes and folders. It does not access the system clipboard; **Select answer** lets you copy with your device’s usual controls. [Community review details](https://github.com/kylianmarceau/qard-obsidian/blob/main/docs/REVIEW_NOTES.md).

[Full guide and development instructions](https://github.com/kylianmarceau/qard-obsidian/blob/main/docs/GUIDE.md) · [Report an issue](https://github.com/kylianmarceau/qard-obsidian/issues) · [Support Qard](https://buymeacoffee.com/kylianmarceau)

[Contributing](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md)

[MIT license](https://github.com/kylianmarceau/qard-obsidian/blob/main/LICENSE)
