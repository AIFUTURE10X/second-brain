# ◆ Second Brain

Clips, notes, links & thoughts — a single-user personal knowledge app.

**Stack:** Next.js 16 (App Router, Turbopack) · React 19 · Neon Postgres · Drizzle ORM · Vercel Blob · Anthropic (auto-tagging) · OpenAI (summaries) · Tailwind CSS

**Satellite clients:** browser extension (`extension/`), Tauri desktop wrapper (`desktop/`), Telegram bot.

## Security model (read this first)

There is **deliberately no login** right now: the web UI is public to anyone
who has the URL, and API routes accept either a same-origin browser request or
the `API_SECRET` bearer token (`x-api-key` header) used by the extension and
scripts. Don't store anything sensitive outside the encrypted vault. A complete
single-user passphrase-auth implementation is parked on the
`phase-0-security` branch, to be finished before the app is ever offered to
other users.

## Features

- **Capture fast** — quick-capture bar mirroring the Telegram grammar: paste a
  URL → link (auto-enriched + AI-tagged), plain text → thought, `/t` → task,
  `/m` → memory, `/idea` → business idea. Voice input included.
- **Business ideas → AI OS** — `/idea <link or idea> [why]` (Telegram or quick
  capture), the extension's "Save page/link as business idea", or adding the tag
  `business-idea` to any card. Phil's AI OS reads tagged cards every 5 minutes
  (`GET /api/items?since=` with the API key, read-only), pulls the transcript or
  page, and breaks it into scored ideas under Tasks → Business Ideas. The AI
  taggers never set this tag (`lib/business-idea.mjs`).
- **Perfected assets → AI OS Asset Library** — the 🗂 button beside 💼 (every card
  layout, table, board and card page) opens a picker of nine categories: Website
  designs, Animations, 3D & interactive, UI components, Sales demos, Automations,
  Skills, Prompts & templates, Playbooks & offers. Tap as many as fit (the one or
  two suggested for the card sit on top, with "Pick both"), then Save: each adds an
  `aios-asset:<category>` tag ("Take it back" removes them all). The AI OS reads them
  on the same `?since=` pull and shelves the card under each category on
  Library → Assets. The AI taggers never set it (`lib/aios-asset.mjs`).
- **Find things later** — hybrid search: Postgres full-text search over a
  weighted, indexed `tsvector` column (title > tags/category > body/notes >
  link metadata) merged with pgvector semantic search (OpenAI
  `text-embedding-3-small`) via reciprocal rank fusion, plus a trigram fuzzy
  fallback for typos and structured `?tag=/?category=/?type=` filters.
  Semantic ranking activates when `OPENAI_API_KEY` is set; embeddings are
  generated after every save.
- **Organize at scale** — saved searches (named filter snapshots as chips),
  archive (hide done/stale cards from the grid without deleting), multi-select
  bulk actions (tag, category, archive, delete), timeline date filters
  (today/week/month/custom with day-grouped headers), and read-later tracking
  on links (unread → reading → read cycle + "To read" filter).
- **Ask my brain** — chat over everything you've saved (RAG with the hybrid
  search + embeddings); answers cite the source cards. Duplicate detection
  warns in the card form when the same URL (tracking params ignored) or a
  near-identical title is already saved.
- **Connect knowledge** — `[[wiki links]]` in card text auto-create related-card
  links on save, card templates prefill type/tags/category/checklist, recurring
  tasks respawn on completion, and reminders support snooze (Telegram inline
  buttons) + daily/weekly/monthly recurrence.
- URL enrichment (OpenGraph + YouTube), AI auto-tagging and categorization,
  category hierarchy, tasks with checklists, note entries per card, related
  cards, Telegram reminders + daily digest + memory-of-the-week crons,
  attachments on Vercel Blob, client-side encrypted vault, JSON/CSV/Markdown
  export, offline read via service worker, cross-device edit-conflict
  detection, near-realtime cross-device sync (focused tabs poll `?since=`
  deltas every 45s; deletes propagate via tombstones), offline write queue
  (failed creates/updates/deletes land in IndexedDB and replay on reconnect
  through the same conflict machinery; the service worker stays read-only).

## Setup

```bash
git clone https://github.com/AIFUTURE10X/second-brain.git
cd second-brain
npm install
cp .env.example .env.local   # fill in values — see comments in the file
```

Database (Neon Postgres):

```bash
node scripts/run-db-setup.mjs   # one-time: pg_trgm + pgvector extensions (push can't create them)
npm run db:push                 # apply schema (interactive — review prompts, never run in CI)
node scripts/backfill-embeddings.mjs   # optional: embed pre-existing cards for semantic search
```

No local setup? The deployed app can migrate its own database — open
`/api/admin/migrate` on your deployment (idempotent, additive only), then
`/api/admin/backfill-embeddings` repeatedly until it reports `remaining: 0`.

Run:

```bash
npm run dev
```

## Commands

```bash
npm run dev        # dev server
npm run build      # production build
npm test           # node --test "tests/*.test.mjs"
npm run lint       # eslint (flat config)
npx tsc --noEmit   # typecheck
npm run db:push    # drizzle-kit push (no migration files by design)
```

Every commit should pass typecheck + lint + test + build — CI
(`.github/workflows/ci.yml`) enforces this on push.

## API

All routes accept `x-api-key: $API_SECRET` (or same-origin browser requests).

| Route | Purpose |
|---|---|
| `GET/POST/PUT/DELETE /api/items` | CRUD; `?q=` hybrid search — indexed FTS merged with pgvector semantic ranking (`x-search-semantic: 1` header when active; `?semantic=0` FTS-only, `?semantic=1` semantic-only) + `x-search-fuzzy` header on typo fallback; `?tag=/?category=/?type=` filters; `?since=<ISO8601>` polling-sync delta → `{ items, deletedIds, serverTime }`; `?archived=1` archive view (default excludes archived); PUT supports optional `expectedUpdatedAt` → `409` + current row on conflict, and `archivedAt` (ISO / null) to archive/restore |
| `POST /api/save` | Automation endpoint (extension/Telegram/scripts): `{url}` or `{text}` or `{title, content}`; optional `attachments` (https URLs of files already uploaded via `/api/upload`) |
| `GET/POST/PUT/PATCH/DELETE /api/categories` | Category CRUD, hierarchy, reorder |
| `GET/POST/PUT/DELETE /api/reminders` | Telegram reminders |
| `GET/POST/DELETE /api/item-relations` | Related-card links |
| `POST /api/tags/merge` | Merge duplicate tags |
| `GET /api/export?format=json\|csv\|markdown` | Backup |
| `POST /api/import` | Restore from JSON export |
| `POST /api/summarize` | OpenAI bullet summary appended to notes |
| `POST /api/ask` | "Ask my brain" — RAG answer + cited source cards (rate-limited) |
| `GET /api/items/duplicates?url=&title=` | Duplicate check: canonical URL match + trigram title similarity |
| `POST /api/upload` | Vercel Blob client-upload handshake |
| `POST /api/telegram` | Bot webhook |
| `GET /api/cron/*` | Vercel crons (require `CRON_SECRET` bearer) |

Request bodies are validated with zod; invalid payloads return
`400 { error, fields }`.

## Satellites

- **Extension** (`extension/`): load unpacked in Chrome, set the deployment URL
  + `API_SECRET` in the popup. The popup's Category list files the capture under
  an existing category or a new one you type. Right-click anywhere for "Save page / link /
  selection to Brain" or "Save page / link as business idea" (result flashes
  on the toolbar badge). After one of these, or the save shortcut, a small prompt offers
  your categories; ignore it and the card stays saved as it is (Chrome 127+). Shortcuts:
  Ctrl/Cmd+Shift+S saves the page, Ctrl/Cmd+Shift+L annotates the page's
  existing card with the highlighted text. On a tab showing a PDF (web or
  local), the popup and Ctrl/Cmd+Shift+S also upload the PDF itself as a card
  attachment. It goes straight to Vercel Blob via a `/api/upload` client
  token, up to 50 MB. Local `file://` PDFs need "Allow access to file URLs"
  switched on for the extension in `chrome://extensions`.
- **Demo pages**: attach a single-file `.html` demo to a card (📎 in the card editor) and
  its 🎯 chip opens it at `/demo/<store id>/<blob path>`. Vercel Blob won't show HTML itself, so the
  app serves the page from its own blob store with a `sandbox` CSP (scripts run, no access
  to the app's cookies or API). The link works without the API key, like the blob URL.
- **Telegram bot**: set `TELEGRAM_BOT_TOKEN` + `TELEGRAM_ALLOWED_USER_ID`, then
  register the webhook against `/api/telegram` (include
  `&secret_token=$TELEGRAM_WEBHOOK_SECRET` if set). Commands: send a URL/text
  to capture, `/t` task, `/m` memory, `/idea <link or idea>` business idea for
  the AI OS, `/find <query>` (same hybrid search as the app),
  `/done <task title or id>`.
- **Desktop** (`desktop/`): Tauri WebView wrapper pointed at the production
  URL; installer built by `.github/workflows/build-desktop.yml`. Includes the
  notification plugin — the in-app bell toggle fires native reminder
  notifications (web Notification API in browsers/PWA).
- **Share links**: the Share action on a card copies a signed read-only URL
  (`/shared/<id>?share=<HMAC>`, secret `SHARE_SECRET` or `API_SECRET`) —
  rotate the secret to revoke all links.
- **Vault extras**: TOTP secrets render live 2FA codes client-side, sensitive
  copies auto-clear the clipboard after 30s, and entries can link to the card
  they belong to.

## Backups

`GET /api/export?format=json` returns everything. Take one before any
`db:push` schema change.
