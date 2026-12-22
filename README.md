# Unfold

Unfold is a PDF workspace for editing documents that were meant to stay flat.
Upload a text-based PDF, edit its paragraphs in place, direct changes in plain
English, and export to PDF, Word, Markdown, or plain text.

## What makes it different

Most converters stop at "download". Unfold turns the PDF's text layer into
editable paragraphs that sit exactly where they are on the page:

- **In-place editing** — click any paragraph or line, type a change. Only edited
  blocks are repainted over the original page image; everything else stays
  crisp in its original layout.
- **AI edits that land in the document** — choose the whole document or one
  block, describe the change, and get back changed blocks (not a chat
  transcript to copy from).
- **Two engines, no lock-in** — a built-in editing engine works with no API key
  at all. Connect a model and freeform rewrites, translation, and tone matching
  switch on automatically.
- **A real working copy** — undo/redo, autosave, version history, and
  restorable snapshots, keyed to a private browser workspace.

## Supported input

- Text-based PDFs up to **40 pages** and **12 MB**
- Scanned/image-only PDFs have no text layer to edit yet (OCR is not included);
  Unfold says so clearly and still lets you add text blocks and export
- Password-protected PDFs must be unlocked before import

## AI providers

Without any configuration, the local engine handles polish, tone, formality,
tightening, summarising, plain language, bullets, title changes, and
find-and-replace. To enable a model, set **one** of these on the server
(`.env`); the first one found is used. Nothing is ever exposed to the browser.

| Provider       | Required variable      | Optional overrides                                              |
| -------------- | ---------------------- | --------------------------------------------------------------- |
| OpenAI         | `OPENAI_API_KEY`       | `OPENAI_MODEL`, `OPENAI_BASE_URL`                               |
| OpenRouter     | `OPENROUTER_API_KEY`   | `OPENROUTER_MODEL`, `OPENROUTER_BASE_URL`, `OPENROUTER_SITE_URL` |
| Groq           | `GROQ_API_KEY`         | `GROQ_MODEL`, `GROQ_BASE_URL`                                   |
| Google Gemini  | `GEMINI_API_KEY`       | `GEMINI_MODEL`, `GEMINI_BASE_URL`                               |
| Anthropic      | `ANTHROPIC_API_KEY`    | `ANTHROPIC_MODEL`, `ANTHROPIC_BASE_URL`                         |

Model output is parsed as strict JSON and every block id is validated against
the blocks in scope before anything is applied. If a provider fails, the local
engine picks up the request and the response says which engine ran.

## Layout limits

Edits are painted inside the block they came from, so the page keeps its
layout. A replacement that is much longer than the original can extend past its
box; the editor measures this and warns you before export.

## Stack

Next.js (App Router) · React 19 · TypeScript · Tailwind CSS v4 · PostgreSQL with
Drizzle ORM · PDF.js 6 (import and rendering) · jsPDF (PDF export) · docx (Word
export).

PDF previews and all exports are produced in the browser. The server stores the
document's page state, the original PDF, and version history per workspace.

## Local development

```bash
npm install
npx drizzle-kit push   # create projects, project_files, revisions tables
npm run dev            # http://localhost:3000
```

`DATABASE_URL` must point at a PostgreSQL instance. No seeding is needed: open
`/workspace?sample=1` to load a generated two-page sample brief, or upload a
PDF.

## Project map

```
src/
  app/
    page.tsx                 marketing site
    workspace/page.tsx       editor workspace
    api/ai/ask, status       instruction -> block edits; engine status
    api/projects, [id]/...   project CRUD, stored PDF, revision history
    api/health               database readiness probe
  components/
    Brand.tsx                logo lockup
    workspace/
      Workspace.tsx          editor state, imports, autosave, exports
      PageCanvas.tsx         page image + editable text hotspots
      ProjectSidebar.tsx     files and page thumbnails
      Inspector.tsx          typography, AI panel, version history
  lib/
    ai/                      local engine, provider adapters, orchestration
    pdf/                     PDF import, export, sample document
    schemas.ts               zod validation for every write path
    types.ts                 shared document model
  db/                        Drizzle schema and client
public/
  pdf.worker.min.mjs         PDF.js worker
```

## Privacy

Documents live in a workspace namespace keyed by a random id in the browser's
local storage — there is no account. Page previews and exports are rendered on
the client. If a model is connected, only the text of the blocks in scope is
sent to that provider for the edit, never the raw PDF.
