import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Download,
  FileText,
  History,
  Layers,
  Sparkles,
  Undo2,
  Upload,
} from "lucide-react";
import { AiAvatar } from "@/components/AiAvatar";
import { Brand } from "@/components/Brand";

const faqs = [
  {
    question: "Is Unfold really a PDF converter?",
    answer:
      "Yes — it takes a text-based PDF and gives you clean PDF, Word, Markdown, and plain-text versions. The difference is that the PDF version stays editable first. You change what it says on the page, then choose how to take it with you.",
  },
  {
    question: "Which PDFs work?",
    answer:
      "Text-based PDFs with selectable text, up to 40 pages and 12 MB. Scanned pages or photographed documents don’t have a text layer, so there is nothing to edit yet; OCR is not included. If that happens, Unfold tells you, and you can still add text over the pages and export them.",
  },
  {
    question: "Does AI keep my layout?",
    answer:
      "AI changes the text inside its existing block; it doesn’t redesign the page. Shortening and light rewrites fit neatly. If a replacement is much longer, it can extend below its block, so the editor marks edited blocks and asks you to glance over the page before export.",
  },
  {
    question: "Do I need an AI key?",
    answer:
      "No. The built-in editing engine handles polish, tone, tightening, plain language, grammar, bullets, title changes, and find-and-replace. If you connect an OpenAI-compatible provider or Anthropic on the server, freeform rewrites, translation, and tone matching switch on automatically.",
  },
  {
    question: "What happens to my files?",
    answer:
      "Your document and version history live in a private workspace keyed to this browser; there is no account to create. PDF previews and exports are rendered in your browser. If a model is connected, only the text blocks in scope are sent to that provider for the edit — never the raw PDF.",
  },
];

function HeroDocument() {
  return (
    <div className="relative mx-auto w-full max-w-[535px] lg:mr-0">
      <div
        aria-hidden="true"
        className="absolute -inset-10 -z-10 rounded-full bg-[radial-gradient(circle_at_62%_38%,rgba(241,216,121,0.62),transparent_56%),radial-gradient(circle_at_18%_76%,rgba(200,71,31,0.16),transparent_52%)] blur-2xl"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-7 top-7 -z-10 hidden h-full rotate-[1.4deg] rounded-[4px] border border-ink/10 bg-paper-2 sm:block"
      />

      <div className="document-shadow relative z-10 mx-auto w-[92%] -rotate-[1.4deg] rounded-[4px] border border-ink/10 bg-[#fffdf8] px-6 py-6 sm:px-9 sm:py-8">
        <div className="flex items-center justify-between border-b border-ink/10 pb-3 font-mono text-[9.5px] uppercase tracking-[0.2em] text-soft">
          <span>Northwind Studio · Q3 brief</span>
          <span>01 / 02</span>
        </div>

        <h2 className="mt-7 font-serif text-[2.2rem] leading-[0.95] tracking-[-0.035em] text-ink sm:text-[2.75rem]">
          A calmer way
          <br />
          <span className="italic">to ship.</span>
        </h2>

        <p className="mt-5 max-w-[38ch] text-[13px] leading-[1.7] text-ink/70 sm:text-[13.5px]">
          A short brief on what changes, what stays the same, and what we need
          from each other before launch.
        </p>

        <div className="relative mt-6 rounded-[4px] border border-dashed border-flame/65 bg-flame/[0.045] px-3 pb-3.5 pt-5">
          <span className="absolute -top-2 left-3 bg-[#fffdf8] px-1.5 font-mono text-[9px] uppercase tracking-[0.18em] text-flame">
            Editing · paragraph 04
          </span>
          <p className="font-serif text-[15px] leading-[1.58] text-ink sm:text-[15.5px]">
            The rough edges left in onboarding do not block launch.{" "}
            <span className="bg-butter/80 px-0.5 decoration-clone">
              More polish in private will help less than a wider release.
            </span>
          </p>
        </div>

        <div className="mt-7 grid grid-cols-3 gap-3 border-t border-ink/10 pt-4">
          {[
            ["14 min", "average setup"],
            ["40%", "faster than before"],
            ["7 / 12", "teams invited a colleague"],
          ].map(([value, label]) => (
            <div key={label}>
              <p className="font-serif text-xl tracking-tight text-ink">{value}</p>
              <p className="mt-0.5 text-[10px] leading-4 text-soft">{label}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="dark-card-shadow animate-float absolute right-0 top-[-1.25rem] z-20 w-[186px] rotate-[2.6deg] rounded-2xl bg-ink p-4 text-paper sm:-right-6 sm:top-[-1.75rem] lg:-right-9">
        <div className="flex items-center gap-2">
          <AiAvatar size={28} />
          <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-paper/80">
            Unfold AI
          </span>
        </div>
        <p className="mt-3 font-serif text-[17px] leading-[1.25] text-paper">
          “Make this more direct.”
        </p>
        <div className="mt-3 flex items-center gap-2 border-t border-white/10 pt-3 text-[11px] text-paper/65">
          <span className="h-1.5 w-1.5 rounded-full bg-sage" />
          3 blocks rewritten · layout kept
        </div>
      </div>

      <div className="animate-float-slow absolute bottom-[-1.5rem] left-0 z-20 flex -rotate-[2.5deg] items-center gap-2 rounded-xl border border-ink/10 bg-butter px-3.5 py-2.5 text-ink card-shadow sm:-left-6">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink text-butter">
          <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
        </span>
        <span className="text-xs font-semibold tracking-tight">
          Numbers untouched
        </span>
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <p className="flex items-center gap-2.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.22em] text-soft">
      <span className="h-1.5 w-1.5 rounded-full bg-flame" aria-hidden="true" />
      {children}
    </p>
  );
}

function ToolkitVisualEdit() {
  return (
    <div className="relative mt-7 h-[170px] overflow-hidden rounded-2xl border border-ink/10 bg-paper-2/70">
      <div className="absolute left-7 top-6 h-[150px] w-[110px] -rotate-3 rounded-[3px] border border-ink/10 bg-paper-3 p-3 shadow-sm">
        <div className="h-1.5 w-10 rounded-full bg-ink/20" />
        <div className="mt-3 space-y-1.5">
          <div className="h-1 w-full rounded-full bg-ink/10" />
          <div className="h-1 w-[84%] rounded-full bg-ink/10" />
          <div className="h-1 w-[92%] rounded-full bg-ink/10" />
          <div className="h-1 w-[68%] rounded-full bg-ink/10" />
        </div>
      </div>
      <div className="absolute left-[112px] top-3 h-[150px] w-[130px] rotate-2 rounded-[3px] border border-ink/10 bg-[#fffdf8] p-3 shadow-md">
        <div className="h-1.5 w-12 rounded-full bg-ink/20" />
        <div className="mt-3 space-y-1.5">
          <div className="h-1 w-full rounded-full bg-ink/10" />
          <div className="h-1 w-[84%] rounded-full bg-ink/10" />
        </div>
        <div className="mt-2 rounded-[3px] border border-dashed border-flame/70 bg-flame/[0.06] p-2">
          <div className="h-1 w-full rounded-full bg-flame/35" />
          <div className="mt-1.5 h-1 w-[78%] rounded-full bg-flame/35" />
          <div className="mt-1.5 h-1 w-[60%] rounded-full bg-flame/25" />
        </div>
        <div className="mt-2 space-y-1.5">
          <div className="h-1 w-[90%] rounded-full bg-ink/10" />
          <div className="h-1 w-[70%] rounded-full bg-ink/10" />
        </div>
      </div>
      <div className="absolute bottom-5 right-5 flex items-center gap-1.5 rounded-full border border-ink/10 bg-paper-3 px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-soft shadow-sm">
        <span className="h-1.5 w-1.5 rounded-full bg-flame" />
        paragraph selected
      </div>
    </div>
  );
}

function ToolkitVisualExits() {
  return (
    <div className="mt-6 space-y-2">
      {[
        ["PDF", "Layout preserved"],
        ["DOCX", "Clean Word document"],
        ["MD", "Headings and bullets"],
        ["TXT", "Plain, unstyled text"],
      ].map(([format, hint]) => (
        <div
          key={format}
          className="flex items-center justify-between gap-3 border-b border-ink/10 pb-2.5 last:border-0 last:pb-0"
        >
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-flame">
            {format}
          </span>
          <span className="text-right text-xs text-soft">{hint}</span>
        </div>
      ))}
    </div>
  );
}

export default function HomePage() {
  return (
    <div className="overflow-x-clip">
      <header className="sticky top-0 z-40 border-b border-ink/10 bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <Brand />
          <nav
            aria-label="Main"
            className="hidden items-center gap-8 text-sm text-soft md:flex"
          >
            <a className="transition-colors hover:text-ink" href="#why">
              Why Unfold
            </a>
            <a className="transition-colors hover:text-ink" href="#toolkit">
              Toolkit
            </a>
            <a className="transition-colors hover:text-ink" href="#ai">
              AI edits
            </a>
            <a className="transition-colors hover:text-ink" href="#how">
              How it works
            </a>
            <Link className="transition-colors hover:text-ink" href="/tools">
              Tools
            </Link>
          </nav>
          <Link
            href="/workspace"
            className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-paper transition-colors hover:bg-flame sm:px-5"
          >
            Open workspace
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative">
          <div className="mx-auto grid max-w-7xl items-center gap-16 px-5 pb-24 pt-14 sm:px-8 lg:grid-cols-[1.02fr_0.98fr] lg:gap-10 lg:pb-32 lg:pt-24">
            <div className="relative z-10">
              <p className="inline-flex items-center gap-2 rounded-full border border-ink/15 bg-paper-3 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-soft">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-flame"
                  aria-hidden="true"
                />
                A PDF editor with a point of view
              </p>

              <h1 className="mt-7 font-serif text-[clamp(3.15rem,8vw,6.6rem)] font-normal leading-[0.88] tracking-[-0.045em] text-ink">
                Don’t just
                <br />
                convert it.
                <br />
                <span className="relative inline-block">
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-[-0.04em] bottom-[0.08em] -z-10 h-[0.33em] -rotate-[1.2deg] bg-butter/85"
                  />
                  <span className="relative italic">Edit it.</span>
                </span>
              </h1>

              <p className="mt-7 max-w-xl text-[17px] leading-[1.75] text-soft sm:text-lg">
                Unfold turns flat PDFs into living documents. Change any
                paragraph in place, ask for a rewrite in plain English, and
                leave with a polished file in the format you actually need.
              </p>

              <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
                <Link
                  href="/workspace"
                  className="group inline-flex h-13 items-center justify-center gap-2.5 rounded-full bg-ink px-6 text-[15px] font-medium text-paper transition-colors hover:bg-flame"
                >
                  Open the workspace
                  <ArrowRight
                    className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
                <Link
                  href="/workspace?sample=1"
                  className="inline-flex h-13 items-center justify-center gap-2 rounded-full border border-ink/20 bg-paper-3/60 px-6 text-[15px] font-medium text-ink transition-colors hover:border-ink/50 hover:bg-paper-3"
                >
                  Try a sample PDF
                  <Upload className="h-4 w-4 text-flame" aria-hidden="true" />
                </Link>
              </div>

              <ul className="mt-9 grid max-w-lg gap-x-6 gap-y-2.5 text-sm text-soft sm:grid-cols-2">
                {[
                  "Paragraphs you can actually edit",
                  "Edits in place, layout kept",
                  "AI with a sensible local fallback",
                  "PDF, Word, Markdown, and text out",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex h-4 w-4 flex-none items-center justify-center rounded-full bg-ink text-paper">
                      <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden="true" />
                    </span>
                    {item}
                  </li>
                ))}
              </ul>

              <p className="mt-6 text-xs text-soft/80">
                Text-based PDFs up to 40 pages and 12 MB. No account needed.
              </p>
            </div>

            <div className="relative pb-8 pt-5 lg:pb-2 lg:pt-0">
              <HeroDocument />
            </div>
          </div>

          <div className="border-y border-ink/10 bg-ink text-paper">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4 sm:px-8">
              <span className="font-serif text-lg italic text-butter">
                PDF in.
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] uppercase tracking-[0.18em] text-paper/75">
                Editable paragraphs
                <span className="text-flame-2">→</span>
                AI edits in place
                <span className="text-flame-2">→</span>
                PDF
                <span className="text-paper/35">/</span>
                DOCX
                <span className="text-paper/35">/</span>
                Markdown
                <span className="text-paper/35">/</span>
                TXT
              </span>
              <span className="font-serif text-lg italic text-butter">
                Anything but flat out.
              </span>
            </div>
          </div>
        </section>

        {/* Why another converter */}
        <section id="why" className="scroll-mt-20">
          <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 sm:py-28">
            <div className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:items-end lg:gap-16">
              <div>
                <SectionLabel>Why another converter?</SectionLabel>
                <h2 className="mt-6 max-w-xl font-serif text-[clamp(2.4rem,5vw,4.2rem)] leading-[0.98] tracking-[-0.035em] text-ink text-balance">
                  Most converters end where the work starts.
                </h2>
              </div>
              <p className="max-w-xl text-[17px] leading-[1.75] text-soft lg:justify-self-end">
                Getting a PDF into another format is table stakes. The harder
                part is changing what it says without breaking how it looks.
                Unfold treats the page as the workspace — not a thing to be
                flattened and rebuilt somewhere else.
              </p>
            </div>

            <div className="card-shadow mt-12 overflow-hidden rounded-[28px] border border-ink/10 bg-paper-3">
              <div className="grid md:grid-cols-2">
                <div className="border-b border-ink/10 p-6 sm:p-9 md:border-b-0 md:border-r">
                  <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-soft">
                    A typical converter
                  </p>
                  <ul className="mt-7 space-y-6">
                    {[
                      ["Ends at download.", "Upload, convert, save, open something else, start fixing."],
                      ["Returns a wall of text.", "Clean copy, maybe. The layout you worked on is gone."],
                      ["One shot.", "A change of mind means uploading the whole file again."],
                      ["No memory.", "Every visit starts from zero."],
                    ].map(([title, body]) => (
                      <li key={title} className="flex gap-3.5">
                        <span className="mt-0.5 font-serif text-xl leading-none text-soft/50">
                          —
                        </span>
                        <div>
                          <h3 className="text-[15px] font-semibold text-ink/80">
                            {title}
                          </h3>
                          <p className="mt-1 text-sm leading-6 text-soft">{body}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="relative overflow-hidden bg-ink p-6 text-paper sm:p-9">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-flame/25 blur-3xl"
                  />
                  <div className="relative">
                    <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-butter">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      Unfold
                    </p>
                    <ul className="mt-7 space-y-6">
                      {[
                        ["Keeps the page you designed.", "Edits are painted into the existing layout, block by block."],
                        ["Gives you paragraphs, not soup.", "Real text with matched weight, alignment, and sampled colour."],
                        ["Takes instruction.", "“Tighten this paragraph.” “Make the tone more confident.” It happens in place."],
                        ["Remembers the thread.", "Undo, snapshots, and version history are built into the workspace."],
                      ].map(([title, body]) => (
                        <li key={title} className="flex gap-3.5">
                          <span className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full bg-butter text-ink">
                            <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                          </span>
                          <div>
                            <h3 className="text-[15px] font-semibold text-paper">
                              {title}
                            </h3>
                            <p className="mt-1 text-sm leading-6 text-paper/65">
                              {body}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Toolkit bento */}
        <section
          id="toolkit"
          className="scroll-mt-20 border-y border-ink/10 bg-paper-3/65"
        >
          <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 sm:py-28">
            <SectionLabel>The toolkit</SectionLabel>
            <div className="mt-6 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
              <h2 className="max-w-2xl font-serif text-[clamp(2.4rem,5vw,4.2rem)] leading-[0.98] tracking-[-0.035em] text-ink text-balance">
                One quiet workspace for the whole messy job.
              </h2>
              <p className="max-w-md text-[16px] leading-[1.7] text-soft">
                Upload, edit, direct, export. No conversion conveyor belt, no
                ten-tab workaround, no reformatting in Word before the real
                work begins.
              </p>
            </div>

            <div className="mt-12 grid gap-4 lg:grid-cols-6">
              <article className="card-shadow rounded-[26px] border border-ink/10 bg-paper p-6 sm:p-8 lg:col-span-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-flame">
                      01 · Edit
                    </p>
                    <h3 className="mt-3 font-serif text-[2rem] leading-[1.02] tracking-[-0.025em] text-ink">
                      Edit the page, not a copy of it.
                    </h3>
                  </div>
                  <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full border border-ink/10 bg-paper-3">
                    <FileText className="h-4 w-4 text-ink" aria-hidden="true" />
                  </span>
                </div>
                <p className="mt-4 text-[15px] leading-[1.7] text-soft">
                  Unfold reads the text layer into editable paragraphs that sit
                  exactly where they do on the page. Click a line, type, or let
                  AI rewrite it. The pages around it stay put.
                </p>
                <ToolkitVisualEdit />
              </article>

              <article className="dark-card-shadow relative overflow-hidden rounded-[26px] bg-ink p-6 text-paper sm:p-8 lg:col-span-3">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-24 top-0 h-64 w-64 rounded-full bg-flame/25 blur-3xl"
                />
                <div className="relative">
                  <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-butter">
                    02 · Direct
                  </p>
                  <h3 className="mt-3 max-w-md font-serif text-[2rem] leading-[1.02] tracking-[-0.025em]">
                    An editor that takes instructions.
                  </h3>
                  <p className="mt-4 max-w-lg text-[15px] leading-[1.7] text-paper/65">
                    Pick a paragraph or the whole document. Say what you want in
                    your own words. Unfold returns the changed blocks — not a
                    chat window you have to copy and paste from.
                  </p>
                  <div className="mt-7 flex flex-wrap gap-2">
                    {[
                      "Tighten this paragraph.",
                      "Make the tone more formal.",
                      "Turn this into bullets.",
                      "Replace “Q4” with “Q3”.",
                    ].map((prompt) => (
                      <span
                        key={prompt}
                        className="rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs text-paper/80"
                      >
                        {prompt}
                      </span>
                    ))}
                  </div>
                  <div className="mt-7 flex items-center gap-3 border-t border-white/10 pt-4 text-xs text-paper/55">
                    <Sparkles className="h-3.5 w-3.5 text-butter" aria-hidden="true" />
                    Works with a connected model or the built-in engine.
                  </div>
                </div>
              </article>

              <article className="card-shadow rounded-[26px] border border-ink/10 bg-paper p-6 sm:p-7 lg:col-span-2">
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-ink/10 bg-paper-3">
                  <Download className="h-4 w-4 text-ink" aria-hidden="true" />
                </span>
                <h3 className="mt-5 font-serif text-[1.65rem] leading-[1.05] tracking-[-0.025em] text-ink">
                  Four clean exits.
                </h3>
                <p className="mt-3 text-sm leading-6 text-soft">
                  Stay in the page, or take the whole document somewhere else
                  in a form that is ready to use.
                </p>
                <ToolkitVisualExits />
              </article>

              <article className="card-shadow rounded-[26px] border border-ink/10 bg-paper p-6 sm:p-7 lg:col-span-2">
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-ink/10 bg-paper-3">
                  <History className="h-4 w-4 text-ink" aria-hidden="true" />
                </span>
                <h3 className="mt-5 font-serif text-[1.65rem] leading-[1.05] tracking-[-0.025em] text-ink">
                  Undo, snapshot, breathe.
                </h3>
                <p className="mt-3 text-sm leading-6 text-soft">
                  Every typing session and AI pass lands on a timeline. Restore
                  a version and carry on from there.
                </p>
                <div className="mt-6 space-y-0">
                  {[
                    ["Undo / redo", "50 steps in-session"],
                    ["Imported from PDF", "the original"],
                    ["AI · tightened summary", "3 blocks changed"],
                    ["Manual snapshot", "yours to keep"],
                  ].map(([label, meta], index) => (
                    <div key={label} className="flex gap-3">
                      <div className="flex w-4 flex-col items-center">
                        <span
                          className={
                            index === 1
                              ? "mt-1.5 h-2.5 w-2.5 flex-none rounded-full bg-flame"
                              : "mt-1.5 h-2.5 w-2.5 flex-none rounded-full border border-ink/25 bg-paper-3"
                          }
                        />
                        {index < 3 ? (
                          <span className="h-full min-h-8 w-px flex-1 bg-ink/12" />
                        ) : null}
                      </div>
                      <div className="pb-4">
                        <p className="text-[13px] font-medium text-ink">{label}</p>
                        <p className="mt-0.5 text-[11px] text-soft">{meta}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </article>

              <article className="card-shadow rounded-[26px] border border-ink/10 bg-paper p-6 sm:p-7 lg:col-span-2">
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-ink/10 bg-paper-3">
                  <Layers className="h-4 w-4 text-ink" aria-hidden="true" />
                </span>
                <h3 className="mt-5 font-serif text-[1.65rem] leading-[1.05] tracking-[-0.025em] text-ink">
                  Good to know.
                </h3>
                <p className="mt-3 text-sm leading-6 text-soft">
                  We would rather tell you the edges than let you find them
                  halfway through.
                </p>
                <ul className="mt-5 space-y-2.5 text-[13px] leading-5 text-ink/80">
                  <li className="flex gap-2.5">
                    <Check className="mt-0.5 h-3.5 w-3.5 flex-none text-flame" aria-hidden="true" />
                    Text-based PDFs, up to 40 pages
                  </li>
                  <li className="flex gap-2.5">
                    <Check className="mt-0.5 h-3.5 w-3.5 flex-none text-flame" aria-hidden="true" />
                    12 MB per file
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-[7px] h-1 w-2.5 flex-none rounded-full bg-soft/50" aria-hidden="true" />
                    Scanned pages need OCR, which is not included
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-[7px] h-1 w-2.5 flex-none rounded-full bg-soft/50" aria-hidden="true" />
                    Very long rewrites can spill past a text box
                  </li>
                </ul>
              </article>
            </div>
          </div>
        </section>

        {/* AI section */}
        <section id="ai" className="relative scroll-mt-20 overflow-hidden bg-ink text-paper">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-24 top-8 h-96 w-96 rounded-full bg-flame/20 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 right-10 h-80 w-80 rounded-full bg-butter/10 blur-3xl"
          />
          <div className="relative mx-auto grid max-w-7xl gap-14 px-5 py-20 sm:px-8 sm:py-28 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
            <div>
              <p className="flex items-center gap-2.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.22em] text-butter">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                The Unfold difference
              </p>
              <h2 className="mt-6 max-w-xl font-serif text-[clamp(2.5rem,5vw,4.3rem)] leading-[0.98] tracking-[-0.035em] text-paper text-balance">
                Give instructions, not formatting lessons.
              </h2>
              <p className="mt-6 max-w-lg text-[17px] leading-[1.75] text-paper/65">
                AI is only useful if it lands where the work is. Here, it edits
                the block you selected, in the page you already have. You stay
                in charge of the words; Unfold handles the placement.
              </p>

              <div className="mt-8 grid gap-3 sm:grid-cols-2">
                {[
                  "Scope a change to one paragraph or the whole file",
                  "Keep facts and numbers unless you ask otherwise",
                  "Undo an AI pass as easily as a typo",
                  "See exactly which blocks changed",
                ].map((item) => (
                  <div key={item} className="flex items-start gap-2.5 text-sm leading-6 text-paper/80">
                    <Check className="mt-1 h-3.5 w-3.5 flex-none text-butter" aria-hidden="true" />
                    {item}
                  </div>
                ))}
              </div>

              <div className="mt-9 rounded-2xl border border-white/10 bg-white/[0.045] p-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-paper/50">
                  Two engines · no lock-in
                </p>
                <p className="mt-3 text-sm leading-6 text-paper/70">
                  Unfold works without an AI key. The built-in engine handles
                  polish, tone, tightening, plain language, bullets, title
                  changes, and find-and-replace. Add a model key on the server
                  and freeform rewrites, translation, and tone matching switch
                  on automatically.
                </p>
              </div>
            </div>

            <div className="relative">
              <div
                aria-hidden="true"
                className="absolute -inset-4 -z-10 rotate-[1.5deg] rounded-[32px] border border-white/10"
              />
              <div className="card-shadow rounded-[28px] bg-paper p-5 text-ink sm:p-7">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/10 pb-4">
                  <div className="flex items-center gap-2.5">
                    <AiAvatar size={34} />
                    <div>
                      <p className="text-sm font-semibold">Unfold AI</p>
                      <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-soft">
                        Scope · whole document
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full border border-ink/10 bg-paper-3 px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-soft">
                    layout kept
                  </span>
                </div>

                <div className="mt-5 flex justify-end">
                  <p className="max-w-[88%] rounded-2xl rounded-br-md bg-ink px-4 py-3 text-[13.5px] leading-6 text-paper">
                    Tighten the brief and make the tone more confident. Keep
                    every number and name exactly as it is.
                  </p>
                </div>

                <div className="mt-4 max-w-[92%]">
                  <div className="rounded-2xl rounded-bl-md border border-ink/10 bg-paper-3 px-4 py-3.5">
                    <p className="text-[13.5px] leading-6 text-ink/85">
                      The rough edges left in onboarding don’t block launch.
                      More polish in private will help less than a wider
                      release.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {["Tighter wording", "More direct", "3 blocks changed"].map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-butter/70 px-2 py-0.5 text-[10.5px] font-medium text-ink"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center gap-2 pl-1 text-[11px] text-soft">
                    <span className="h-1.5 w-1.5 rounded-full bg-moss" />
                    Facts, figures, and names left alone
                  </div>
                </div>

                <div className="mt-6 flex items-center justify-between gap-3 border-t border-ink/10 pt-4">
                  <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-soft">
                    One instruction · three changed blocks
                  </p>
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink">
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Undoable
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="scroll-mt-20">
          <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 sm:py-28">
            <SectionLabel>How it works</SectionLabel>
            <div className="mt-6 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
              <h2 className="max-w-2xl font-serif text-[clamp(2.4rem,5vw,4.2rem)] leading-[0.98] tracking-[-0.035em] text-ink text-balance">
                From flat file to finished thought in three moves.
              </h2>
              <Link
                href="/workspace?sample=1"
                className="group inline-flex items-center gap-2 self-start text-sm font-medium text-ink underline decoration-flame decoration-2 underline-offset-4 transition-colors hover:text-flame lg:self-auto"
              >
                See it with a sample PDF
                <ArrowUpRight
                  className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  aria-hidden="true"
                />
              </Link>
            </div>

            <div className="mt-12 grid gap-x-8 gap-y-10 md:grid-cols-3">
              {[
                {
                  number: "01",
                  title: "Bring a PDF",
                  body: "Drop in a text-based PDF, or start with our sample brief. Unfold reads the page and turns its text layer into editable paragraphs.",
                  note: "Up to 40 pages · 12 MB",
                },
                {
                  number: "02",
                  title: "Work on it like a doc",
                  body: "Click a paragraph and type. Or choose a scope and describe the edit you want. Undo, try again, and keep a snapshot when it feels right.",
                  note: "Text, tone, structure, and pages",
                },
                {
                  number: "03",
                  title: "Export without rebuilding",
                  body: "Keep the layout as a PDF, or take a clean reflow as Word, Markdown, or plain text. Your workspace and version history stay here.",
                  note: "PDF · DOCX · MD · TXT",
                },
              ].map((step) => (
                <div key={step.number} className="border-t border-ink/15 pt-6">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="font-serif text-[3.2rem] leading-none tracking-[-0.04em] text-flame">
                      {step.number}
                    </span>
                    <span className="text-right font-mono text-[9.5px] uppercase tracking-[0.16em] text-soft">
                      {step.note}
                    </span>
                  </div>
                  <h3 className="mt-7 font-serif text-[1.9rem] leading-[1.05] tracking-[-0.025em] text-ink">
                    {step.title}
                  </h3>
                  <p className="mt-3 text-[15px] leading-[1.75] text-soft">
                    {step.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section
          id="faq"
          className="scroll-mt-20 border-y border-ink/10 bg-paper-3/65"
        >
          <div className="mx-auto grid max-w-7xl gap-10 px-5 py-20 sm:px-8 sm:py-28 lg:grid-cols-[0.72fr_1.28fr] lg:gap-20">
            <div>
              <SectionLabel>Straight answers</SectionLabel>
              <h2 className="mt-6 font-serif text-[clamp(2.3rem,4.5vw,3.8rem)] leading-[0.99] tracking-[-0.035em] text-ink text-balance">
                The bits people ask before they upload.
              </h2>
              <p className="mt-5 max-w-sm text-[15px] leading-[1.75] text-soft">
                Still wondering something? The workspace is free to open, and
                the sample file is there to be poked at.
              </p>
            </div>
            <div className="divide-y divide-ink/10 border-y border-ink/10">
              {faqs.map((faq, index) => (
                <details
                  key={faq.question}
                  className="group py-5"
                  open={index === 0}
                >
                  <summary className="hide-native-details-marker flex cursor-pointer list-none items-start justify-between gap-5 text-left font-serif text-[1.3rem] leading-snug tracking-[-0.015em] text-ink marker:hidden">
                    {faq.question}
                    <span
                      aria-hidden="true"
                      className="mt-1 flex h-6 w-6 flex-none items-center justify-center rounded-full border border-ink/15 bg-paper text-lg leading-none text-ink transition-transform duration-200 group-open:rotate-45"
                    >
                      +
                    </span>
                  </summary>
                  <p className="mt-3 max-w-2xl pr-8 text-[15px] leading-[1.75] text-soft">
                    {faq.answer}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="px-5 py-20 sm:px-8 sm:py-24">
          <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[32px] border border-ink/10 bg-butter px-6 py-14 sm:px-12 sm:py-20">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-20 -top-24 h-80 w-80 rounded-full bg-flame/25 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-28 left-1/3 h-64 w-64 rounded-full bg-paper/50 blur-3xl"
            />
            <div className="relative flex flex-col gap-10 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.22em] text-ink/55">
                  Your move
                </p>
                <h2 className="mt-5 max-w-3xl font-serif text-[clamp(2.7rem,6vw,5.2rem)] leading-[0.9] tracking-[-0.04em] text-ink text-balance">
                  Your PDF has more to say.
                  <br />
                  <span className="italic">Let it.</span>
                </h2>
                <p className="mt-6 max-w-lg text-[16px] leading-[1.7] text-ink/70">
                  Open the workspace, bring a file, and click the first line
                  you would have rewritten in Word.
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row lg:flex-col lg:items-stretch">
                <Link
                  href="/workspace"
                  className="group inline-flex h-13 items-center justify-center gap-2.5 rounded-full bg-ink px-6 text-[15px] font-medium text-paper transition-colors hover:bg-flame"
                >
                  Open the workspace
                  <ArrowRight
                    className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
                <Link
                  href="/workspace?sample=1"
                  className="inline-flex h-13 items-center justify-center gap-2 rounded-full border border-ink/25 px-6 text-[15px] font-medium text-ink transition-colors hover:border-ink/60 hover:bg-paper/30"
                >
                  Try the sample brief
                  <Upload className="h-4 w-4" aria-hidden="true" />
                </Link>
                <p className="mt-1 text-center text-xs text-ink/55">
                  No sign-up · your workspace lives in this browser
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-ink/10">
        <div className="mx-auto flex max-w-7xl flex-col gap-8 px-5 py-10 sm:px-8 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <Brand />
            <p className="mt-3 max-w-sm text-sm leading-6 text-soft">
              A PDF workspace for people who would rather edit the page than
              rebuild it somewhere else.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-soft">
            <a className="transition-colors hover:text-ink" href="#why">
              Why Unfold
            </a>
            <a className="transition-colors hover:text-ink" href="#toolkit">
              Toolkit
            </a>
            <a className="transition-colors hover:text-ink" href="#faq">
              Questions
            </a>
            <Link className="transition-colors hover:text-ink" href="/tools">
              Tools
            </Link>
            <Link className="transition-colors hover:text-ink" href="/workspace">
              Workspace
            </Link>
          </div>
        </div>
        <div className="border-t border-ink/10">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 px-5 py-5 text-[11px] text-soft/80 sm:flex-row sm:items-center sm:justify-between sm:px-8">
            <p>© 2026 Unfold. Edit first, convert second.</p>
            <p>Built with Next.js, PostgreSQL, PDF.js, and a stubborn dislike of flat files.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
