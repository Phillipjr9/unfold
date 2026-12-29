# DocUnfold

DocUnfold is a workspace for editing documents that were meant to stay flat.
Upload a PDF, a scan, or a JPEG or PNG picture, edit its paragraphs in place in
the fonts they were printed in (or the closest match), direct changes in plain
English, and export to PDF, the original picture format, Word, Markdown, or
plain text.

## What makes it different

Most converters stop at "download". DocUnfold turns a page into editable
paragraphs that sit exactly where they were:

- **In-place editing** — click any paragraph or line and type a change. Only
  edited blocks are repainted; everything else keeps its original layout.
- **The document's own fonts** — a PDF's embedded fonts are reused on screen
  and in exports. New words in pictures and scans are built from the letters
  printed there.
- **AI edits that land in the document** — choose the whole document or one
  block, describe the change, and get back changed blocks (not a chat
  transcript to copy from).
- **Two engines, no lock-in** — a built-in editing engine works with no API key
  at all. Connect a model and freeform rewrites, translation, and tone matching
  switch on automatically.
- **A real working copy** — undo/redo, autosave, version history, and
  restorable snapshots, keyed to a private browser workspace.

## Supported input

- PDFs up to **40 pages** and **12 MB**
- JPEG and PNG pictures up to **12 MB**
- Scanned pages and pictures are read with text recognition in the browser
  (**English only**; up to 20 scanned pages per PDF)
- Password-protected PDFs must be unlocked before import

## Fonts

- **Embedded in the PDF**: the editor and the exports use that font, letter by
  letter, including letters the pages never showed when the file carries them.
  Most PDFs carry only the letters they use. Only the characters the file
  really lacks come from somewhere else (DocUnfold's copy of the family, or a
  similar font scaled to the same letter height), and the panel lists them.
  Finding unshown letters needs a TrueType font that names them; for other
  kinds, only the letters the pages show are reused.
- **Named but not embedded**: replaced by a font with the same letter widths
  where there is one (Arimo for Arial, Carlito for Calibri, and so on).
- **Pictures and scans** carry no font information. Letters for new words are
  cut from the picture's own text of the same style. A letter the picture never
  shows is drawn with the closest library family, adjusted to the printed
  weight, size, and sharpness. When there is nothing usable to cut (very small
  print, for instance), new words are set in the library family.

The panel on the right says which of these applies to the selected block. The
library is 62 open-licence families in Latin scripts, served by the app itself.

### Your own fonts

**Add font** takes a `.ttf`, `.otf`, or `.woff` file of up to 8 MB (not `.woff2`
or `.ttc`, which can't go into a PDF). Use it for a licensed or unusual font you
have the file for.

- It's kept in this browser (IndexedDB) and never uploaded, so it isn't part of
  the repository or the deployment, and another browser needs the file again.
- It appears in the font list. Where a PDF names the same font, it supplies the
  letters the PDF doesn't carry. Pictures opened after adding it can be matched
  to it, and missing letters are drawn from it.
- An exported PDF holds only the glyphs it shows. Check that your font licence
  allows embedding.

## AI providers

Without any configuration, the local engine handles polish, tone, formality,
tightening, summarising, plain language, bullets, title changes, and
find-and-replace. To enable a model, set **one** of these on the server
(`.env`); the first one found is used. Nothing is ever exposed to the browser.

| Provider       | Required variable      | Default model           | Optional overrides                                               |
| -------------- | ---------------------- | ----------------------- | ---------------------------------------------------------------- |
| OpenAI         | `OPENAI_API_KEY`       | `gpt-6-luna`            | `OPENAI_MODEL`, `OPENAI_BASE_URL`                                |
| OpenRouter     | `OPENROUTER_API_KEY`   | `openai/gpt-6-luna`     | `OPENROUTER_MODEL`, `OPENROUTER_BASE_URL`, `OPENROUTER_SITE_URL` |
| Groq           | `GROQ_API_KEY`         | `openai/gpt-oss-120b`   | `GROQ_MODEL`, `GROQ_BASE_URL`                                    |
| Google Gemini  | `GEMINI_API_KEY`       | `gemini-3.5-flash-lite` | `GEMINI_MODEL`, `GEMINI_BASE_URL`                                |
| Anthropic      | `ANTHROPIC_API_KEY`    | `claude-haiku-5-5`      | `ANTHROPIC_MODEL`, `ANTHROPIC_BASE_URL`                          |

There are no accounts, so anyone who can open the site can use the key. DocUnfold
refuses requests from other websites' pages and allows each visitor 40 model
calls per 10-minute window (300 per server instance); past that, the built-in
engine answers. These counts are held in memory, so **set a spending limit with your
provider** as the real protection.

Model output is parsed as strict JSON and every block id is validated against
the blocks in scope before anything is applied. If a provider fails, the local
engine picks up the request and the response says which engine ran.

## Layout limits

Edits are set inside the block they came from, so the page keeps its layout. A
replacement much longer than the original can extend past its box; the editor
measures this and warns you while the block is selected.

In pictures and scans, the words you didn't change keep their original pixels
and only new words are set, so a line that mixes styles keeps them on the
untouched words. Old words are filled in from the colours and grain around them.
That is clean on plain, gradient, and paper backgrounds and can leave a soft
patch on busy photos. Shadows and outlines around lettering aren't recreated on
new words.

Photos tilted by up to about 10° are read level, and edits follow the tilt.
Pictures with small print are enlarged for reading. Perspective (a page
photographed at an angle) isn't corrected.

## PDF export

- A page you haven't changed is copied from the imported file, so its text,
  fonts, and web links stay as they were. Links to other pages are dropped.
- A changed page is saved as the original page image, with the replaced or
  deleted words painted out of the image itself. New text is written as real PDF
  text in the block's font, and invisible text over the rest keeps it selectable
  and searchable.
- Some files can't be copied safely (encrypted, hidden layers, form fields or
  comments); those pages are rebuilt the same way as changed ones.
- Characters that none of a block's fonts contain are simplified or written as
  `?`, and the editor tells you when that happens.

## Tools

Each tool on `/tools` gives its result with a **Share** and a **Download**
button; nothing is saved to the device until you press Download.
Rotate, Add Watermark, Annotate, Add Image, and eSign also take a JPEG or PNG
and give the same kind of picture back. **Edit Image** opens a picture in the
editor to change its text, and **Share File** sends a PDF or picture as it is.

## Sharing

**Share**, in the editor and on every tool result, hands the finished file to
other apps through the Web Share API, without saving it first and without
uploading it from this site. The device's own share menu lists the apps that
take the file.

- A PDF can be shared as it is or as pictures of its pages (the first 10), for
  posts on Instagram, Facebook, or X, which don't take PDFs.
- Browsers differ. Safari, and Chrome or Edge on Android, Windows, macOS, and
  ChromeOS, can hand over files; Firefox and Chrome on Linux can't. Chrome and
  Edge only hand over PDFs, pictures, and text, not Word, PowerPoint, Markdown,
  or ZIP files.
- On a computer, pictures can also be copied and pasted into WhatsApp,
  Facebook, X, LinkedIn, Telegram, or Gmail; the dialog copies and opens them.
- Sharing needs HTTPS (or localhost), and is blocked inside another site's
  frame unless that frame allows it.
- A public link to a file isn't offered, since it would mean uploading it.

## Picture export

A JPEG or PNG can be saved back in the same format at its original size, with
only the edited areas repainted. More than one page downloads as a zip.

## Stack

Next.js (App Router) · React 19 · TypeScript · Tailwind CSS v4 · PostgreSQL with
Drizzle ORM · PDF.js 6 (import and rendering) · pdf-lib with fontkit (PDF
export) · Tesseract.js (text recognition) · Fontsource (font library) · docx
(Word export) · jsPDF (sample document and tools).

Page previews, text recognition, and all exports run in the browser. The server
stores the document's page state, the original file, and version history per
workspace.

Serverless hosts cap request and response sizes (4.5 MB on Vercel), so files
upload in 3 MB pieces, large page data is sent gzipped, and large responses are
streamed.

## Local development

```bash
npm install
npx drizzle-kit push   # only with a database: create its three tables
npm run dev            # http://localhost:3000
```

`predev` and `prebuild` copy the font library, the recognition engine, and
PDF.js assets from `node_modules` into `public/vendor`.

A database is optional. With `DATABASE_URL` (or `POSTGRES_URL`, which Vercel's
Supabase connection sets) pointing at PostgreSQL, documents and their versions
are saved there. Without one they are saved in the visitor's browser, so the
site works with no setup; clearing the browser's data removes them, and they
aren't moved over if a database is added later. No seeding is needed: open
`/workspace?sample=1` to load a generated two-page sample brief, or upload a
file.

## Project map

```
src/
  app/
    page.tsx                 marketing site
    workspace/page.tsx       editor workspace
    tools/page.tsx           one-off tools: organize, stamp, sign, convert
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
    image/                   text recognition, font matching, lettering, export
    fonts/                   font library, embedded fonts, line layout
    schemas.ts               zod validation for every write path
    types.ts                 shared document model
    local-store.ts           the browser's stand-in when there's no database
  db/                        Drizzle schema and client
public/
  pdf.worker.min.mjs         PDF.js worker
  vendor/                    generated by scripts/vendor-assets.mjs
```

## Privacy

Documents live in a workspace namespace keyed by a random id in the browser's
local storage — there is no account. Without a database, the documents
themselves stay in that browser too. Page previews and exports are rendered on
the client, and fonts you add stay there too. If a model is connected, only the text of the blocks in scope is
sent to that provider for the edit, never the file itself. Sharing hands a file
from your browser to the app you choose.
