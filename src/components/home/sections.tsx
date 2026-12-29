import Link from "next/link";
import { Brand } from "@/components/Brand";
import { Icon } from "@/components/Icon";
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
        <p className="flex items-center gap-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-flame-2">
          <span className="h-px w-7 bg-flame-2" aria-hidden="true" />
          {eyebrow}
        </p>
        <h2 className="hp-display text-balance mt-5 max-w-2xl text-[clamp(2.7rem,6vw,4.9rem)] leading-[0.96] text-paper">
          {title}
        </h2>
      </div>
      {children ? (
        <p className="max-w-md text-[16px] leading-[1.75] text-paper/60 lg:pb-1.5">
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
    body: "Drop it on this page, choose a file, or start with the sample brief. DocUnfold turns the text into paragraphs, reading it from the image when it has to.",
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
      <div aria-hidden="true" className="absolute inset-x-0 top-[5px] hidden h-px bg-white/15 md:block">
        <div className="hp-fill h-full bg-flame" />
      </div>
      <ol className="grid gap-10 md:grid-cols-3 md:gap-8">
        {STEPS.map((step) => (
          <li key={step.number} className="hp-reveal relative">
            <span
              aria-hidden="true"
              className="block h-[11px] w-[11px] rounded-full bg-flame ring-[6px] ring-night"
            />
            <p className="hp-display mt-6 text-[5.5rem] italic leading-none text-paper/20">
              {step.number}
            </p>
            <h3 className="hp-display mt-3 text-[2.1rem] leading-[1.02] text-paper">
              {step.title}
            </h3>
            <p className="mt-3 max-w-sm text-[15px] leading-[1.75] text-paper/60">
              {step.body}
            </p>
            <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.18em] text-flame-2">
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
    question: "Is DocUnfold a PDF converter?",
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
      "In a PDF, DocUnfold reuses the font stored in the file. PDFs often carry only the letters they used, so if your new words need others, it switches to a full copy of that family from its open library, or the closest one, and tells you which. A picture carries no font at all: DocUnfold compares letter shapes with 62 open families and picks the closest. That is an estimate, and you can change it.",
  },
  {
    question: "Does AI keep my layout?",
    answer:
      "AI changes the text inside its existing block; it doesn’t redesign the page. Shortening and light rewrites fit neatly. A much longer replacement can run below its block: edited blocks are outlined, and the editor warns you when the selected one has outgrown its box.",
  },
  {
    question: "Do I need an AI key?",
    answer:
      "No. The built-in engine handles polish, tone, tightening, plain language, grammar, bullets, title changes, and find-and-replace. It is the one running in the demo above. Freeform rewrites and translation need a language model, which whoever runs the site connects with an OpenAI, OpenRouter, Groq, Gemini, or Anthropic key.",
  },
  {
    question: "What happens to my files?",
    answer:
      "Documents you open in the editor are kept with their version history in a workspace tied to this browser: on the server if this site has a database, otherwise in the browser itself. There is no account. Previews, text recognition, and exports run in your browser, and if a model is connected it receives only the text blocks in scope and their styles, never the file. The tools process files in your browser. Share hands a finished file to the app you pick; this site doesn’t upload it.",
  },
];

export function Faq() {
  return (
    <div className="divide-y divide-white/10 border-y border-white/10">
      {FAQS.map((faq, index) => (
        <details key={faq.question} name="faq" className="group py-6" open={index === 0}>
          <summary className="hide-native-details-marker hp-display flex cursor-pointer list-none items-start justify-between gap-5 text-[1.65rem] leading-[1.15] text-paper">
            {faq.question}
            <span
              aria-hidden="true"
              className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-paper/90"
            >
              <span className="flex group-open:hidden">
                <Icon name="plus.webp" size={18} />
              </span>
              <span className="hidden group-open:flex">
                <Icon name="minus.webp" size={18} />
              </span>
            </span>
          </summary>
          <p className="mt-3 max-w-2xl pr-10 text-[15px] leading-[1.8] text-paper/60">
            {faq.answer}
          </p>
        </details>
      ))}
    </div>
  );
}

export function FinalCta() {
  return (
    <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[36px] border border-white/12 bg-night-2 px-5 py-14 sm:px-12 sm:py-20">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-40 h-[34rem] w-[34rem] rounded-full bg-[radial-gradient(closest-side,rgba(200,71,31,0.45),transparent)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-52 left-[10%] h-[30rem] w-[30rem] rounded-full bg-[radial-gradient(closest-side,rgba(58,128,98,0.4),transparent)]"
      />
      <div className="relative grid items-center gap-10 lg:grid-cols-[1.15fr_0.85fr]">
        <div>
          <h2 className="hp-display text-balance text-[clamp(3.2rem,8vw,6.8rem)] leading-[0.94] text-paper">
            Your page has more to say. <span className="hp-gradient italic">Let it.</span>
          </h2>
          <p className="mt-6 max-w-lg text-[16px] leading-[1.7] text-paper/65">
            Bring a file and click the first line you would have rewritten in
            Word.
          </p>
        </div>

        <div>
          <ChoosePdfButton className="group flex w-full flex-col items-center rounded-[28px] border-2 border-dashed border-white/25 bg-white/[0.04] px-6 py-10 text-center transition-colors hover:border-butter hover:bg-white/[0.07]">
            <Icon name="folder.webp" size={64} className="transition-transform duration-300 group-hover:-translate-y-1 group-hover:-rotate-6" />
            <span className="hp-display mt-5 text-[2rem] leading-none text-paper">
              Drop a file here
            </span>
            <span className="mt-2 text-sm text-paper/55">
              PDF, JPEG, or PNG · up to 12 MB
            </span>
          </ChoosePdfButton>
          <Link
            href="/workspace?sample=1"
            className="group mx-auto mt-4 flex w-fit items-center gap-2 text-sm font-medium text-paper underline decoration-paper/30 decoration-2 underline-offset-4 hover:decoration-butter"
          >
            Try the sample brief instead
            <Icon name="arrow-right.webp" size={18} className="transition-transform group-hover:translate-x-0.5" />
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
      ["Why DocUnfold", "#why"],
      ["How it works", "#how"],
      ["Questions", "#faq"],
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="overflow-hidden border-t border-white/10 bg-black/25 text-paper">
      <div className="mx-auto max-w-7xl px-5 pt-16 sm:px-8">
        <div className="grid gap-10 md:grid-cols-[1.4fr_2fr]">
          <div>
            <Brand light />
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

        <div className="mt-14 flex flex-col gap-2 border-t border-white/10 pt-5 text-[11px] text-paper/50 sm:flex-row sm:justify-between">
          <p>© 2026 DocUnfold. Edit first, convert second.</p>
          <p>Built with Next.js, PostgreSQL, PDF.js, and a stubborn dislike of flat files.</p>
        </div>
        <p
          aria-hidden="true"
          className="hp-display pointer-events-none mt-2 select-none text-center text-[32vw] italic leading-[0.78] text-paper/[0.05] xl:text-[26rem]"
        >
          DocUnfold
        </p>
      </div>
    </footer>
  );
}
