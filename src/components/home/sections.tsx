import Link from "next/link";
import { ArrowRight, FileUp } from "lucide-react";
import { Brand } from "@/components/Brand";
import { toolHref } from "@/lib/tools/catalog";
import { ChoosePdfButton } from "./OpenPdf";

export function SectionHeading({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="hp-reveal flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-16">
      <div>
        <p className="flex items-center gap-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-flame">
          <span className="h-px w-7 bg-flame" aria-hidden="true" />
          {eyebrow}
        </p>
        <h2 className="hp-display text-balance mt-5 max-w-2xl text-[clamp(2.7rem,6vw,4.9rem)] leading-[0.96] text-ink">
          {title}
        </h2>
      </div>
      {children ? (
        <p className="max-w-md text-[16px] leading-[1.75] text-soft lg:pb-1.5">
          {children}
        </p>
      ) : null}
    </div>
  );
}

const STEPS = [
  {
    number: "01",
    title: "Bring a PDF or picture",
    body: "Drop it on this page, choose a file, or start with the sample brief. Unfold turns the text into paragraphs, reading it from the image when it has to.",
    note: "PDF · JPEG · PNG · up to 12 MB",
  },
  {
    number: "02",
    title: "Work on it like a doc",
    body: "Click a paragraph and type, or describe the edit for a selection or the whole document. Undo, and try again.",
    note: "Text, tone, structure, pages",
  },
  {
    number: "03",
    title: "Export without rebuilding",
    body: "Keep the layout as a PDF, save a picture as a picture, or take a clean reflow as Word, Markdown, or plain text.",
    note: "PDF · JPG · PNG · DOCX · MD · TXT",
  },
];

export function HowItWorks() {
  return (
    <div className="relative mt-14">
      <div aria-hidden="true" className="absolute inset-x-0 top-[5px] hidden h-px bg-ink/15 md:block">
        <div className="hp-fill h-full bg-flame" />
      </div>
      <ol className="grid gap-10 md:grid-cols-3 md:gap-8">
        {STEPS.map((step) => (
          <li key={step.number} className="hp-reveal relative">
            <span
              aria-hidden="true"
              className="block h-[11px] w-[11px] rounded-full bg-flame ring-[6px] ring-paper"
            />
            <p className="hp-display mt-6 text-[5.5rem] italic leading-none text-ink/15">
              {step.number}
            </p>
            <h3 className="hp-display mt-3 text-[2.1rem] leading-[1.02] text-ink">
              {step.title}
            </h3>
            <p className="mt-3 max-w-sm text-[15px] leading-[1.75] text-soft">
              {step.body}
            </p>
            <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.18em] text-flame">
              {step.note}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

const FAQS = [
  {
    question: "Is Unfold a PDF converter?",
    answer:
      "It converts: a PDF can leave as PDF, Word, Markdown, or plain text, and a picture can also stay a picture. The difference is that you can change what it says first, on the page itself.",
  },
  {
    question: "Which files work?",
    answer:
      "PDFs up to 40 pages, and JPEG or PNG images, up to 12 MB. A PDF’s text comes from its text layer. Pictures and scanned pages (up to 20 per file) are read by text recognition in your browser, in English only, so check the words. Handwriting and busy photos read poorly.",
  },
  {
    question: "Will my edits use the same font?",
    answer:
      "In a PDF, Unfold reuses the font stored in the file. PDFs often carry only the letters they used, so if your new words need others, it switches to a full copy of that family from its open library, or the closest one, and tells you which. A picture carries no font at all: Unfold compares letter shapes with 39 open families and picks the closest. That is an estimate, and you can change it.",
  },
  {
    question: "Does AI keep my layout?",
    answer:
      "AI changes the text inside its existing block; it doesn’t redesign the page. Shortening and light rewrites fit neatly. A much longer replacement can run below its block: edited blocks are outlined, and the editor warns you when the selected one has outgrown its box.",
  },
  {
    question: "Do I need an AI key?",
    answer:
      "No. The built-in engine handles polish, tone, tightening, plain language, grammar, bullets, title changes, and find-and-replace. It is the one running in the demo above. Add an OpenAI, OpenRouter, Groq, Gemini, or Anthropic key on the server for freeform rewrites and translation.",
  },
  {
    question: "What happens to my files?",
    answer:
      "Documents you open in the editor are kept with their version history in a workspace tied to this browser: on the server if this site has a database, otherwise in the browser itself. There is no account. Previews, text recognition, and exports run in your browser, and if a model is connected it receives only the text blocks in scope and their styles, never the file. The tools process files in your browser. Share hands a finished file to the app you pick; this site doesn’t upload it.",
  },
];

export function Faq() {
  return (
    <div className="divide-y divide-ink/10 border-y border-ink/10">
      {FAQS.map((faq, index) => (
        <details key={faq.question} name="faq" className="group py-6" open={index === 0}>
          <summary className="hide-native-details-marker hp-display flex cursor-pointer list-none items-start justify-between gap-5 text-[1.65rem] leading-[1.15] text-ink">
            {faq.question}
            <span
              aria-hidden="true"
              className="flex h-8 w-8 flex-none items-center justify-center rounded-full border border-ink/15 font-sans text-lg leading-none text-ink transition-[transform,background-color,color] duration-200 group-open:rotate-45 group-open:bg-ink group-open:text-paper"
            >
              +
            </span>
          </summary>
          <p className="mt-3 max-w-2xl pr-10 text-[15px] leading-[1.8] text-soft">
            {faq.answer}
          </p>
        </details>
      ))}
    </div>
  );
}

export function FinalCta() {
  return (
    <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[36px] bg-butter px-5 py-14 sm:px-12 sm:py-20">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-32 h-[26rem] w-[26rem] rounded-full bg-flame/30 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-36 left-1/4 h-80 w-80 rounded-full bg-paper-3/70 blur-3xl"
      />
      <div className="relative grid items-center gap-10 lg:grid-cols-[1.15fr_0.85fr]">
        <div>
          <h2 className="hp-display text-balance text-[clamp(3.2rem,8vw,6.8rem)] leading-[0.9] text-ink">
            Your page has more to say. <span className="italic">Let it.</span>
          </h2>
          <p className="mt-6 max-w-lg text-[16px] leading-[1.7] text-ink/70">
            Bring a file and click the first line you would have rewritten in
            Word.
          </p>
        </div>

        <div>
          <ChoosePdfButton className="group flex w-full flex-col items-center rounded-[28px] border-2 border-dashed border-ink/35 bg-paper-3/55 px-6 py-10 text-center transition-colors hover:border-ink hover:bg-paper-3">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-ink text-butter transition-transform duration-300 group-hover:-translate-y-1 group-hover:-rotate-6">
              <FileUp className="h-6 w-6" aria-hidden="true" />
            </span>
            <span className="hp-display mt-5 text-[2rem] leading-none text-ink">
              Drop a file here
            </span>
            <span className="mt-2 text-sm text-ink/60">
              PDF, JPEG, or PNG · up to 12 MB
            </span>
          </ChoosePdfButton>
          <Link
            href="/workspace?sample=1"
            className="group mx-auto mt-4 flex w-fit items-center gap-2 text-sm font-medium text-ink underline decoration-ink/30 decoration-2 underline-offset-4 hover:decoration-ink"
          >
            Try the sample brief instead
            <ArrowRight
              className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        </div>
      </div>
    </div>
  );
}

const FOOTER_COLUMNS = [
  {
    heading: "Editor",
    links: [
      ["Open workspace", "/workspace"],
      ["Sample brief", "/workspace?sample=1"],
      ["Live demo", "#demo"],
    ],
  },
  {
    heading: "Popular tools",
    links: [
      ["Merge PDF", toolHref("merge")],
      ["Compress PDF", toolHref("compress")],
      ["PDF to Word", toolHref("pdf2word")],
      ["All tools", "/tools"],
    ],
  },
  {
    heading: "About",
    links: [
      ["Why Unfold", "#why"],
      ["How it works", "#how"],
      ["Questions", "#faq"],
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="overflow-hidden bg-ink text-paper">
      <div className="mx-auto max-w-7xl px-5 pt-16 sm:px-8">
        <div className="grid gap-10 md:grid-cols-[1.4fr_2fr]">
          <div>
            <div className="inline-flex rounded-2xl bg-paper px-3 py-2">
              <Brand />
            </div>
            <p className="mt-5 max-w-xs text-sm leading-6 text-paper/60">
              A PDF workspace for people who would rather edit the page than
              rebuild it somewhere else.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
            {FOOTER_COLUMNS.map((column) => (
              <nav key={column.heading} aria-label={column.heading}>
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-butter">
                  {column.heading}
                </p>
                <ul className="mt-4 space-y-2.5 text-sm">
                  {column.links.map(([label, href]) => (
                    <li key={label}>
                      <Link href={href} className="text-paper/65 transition-colors hover:text-paper">
                        {label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>

        <div className="mt-14 flex flex-col gap-2 border-t border-white/10 pt-5 text-[11px] text-paper/45 sm:flex-row sm:justify-between">
          <p>© 2026 Unfold. Edit first, convert second.</p>
          <p>Built with Next.js, PostgreSQL, PDF.js, and a stubborn dislike of flat files.</p>
        </div>
        <p
          aria-hidden="true"
          className="hp-display pointer-events-none mt-2 select-none text-center text-[32vw] italic leading-[0.78] text-paper/[0.07] xl:text-[26rem]"
        >
          Unfold
        </p>
      </div>
    </footer>
  );
}
