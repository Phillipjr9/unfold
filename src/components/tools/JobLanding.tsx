import Link from "next/link";
import { Brand } from "@/components/Brand";
import { Icon } from "@/components/Icon";
import { toolHref, type ToolId } from "@/lib/tools/catalog";

/**
 * One landing page per job a person searches for ("fill out a PDF form",
 * "sign a PDF"…). Each page explains the job honestly — including where a
 * tool is deliberately simple — and sends the person into the tools hub with
 * that tool already open (or the workspace, for editing scans).
 */
export type Job = {
  slug: string;
  metaTitle: string;
  metaDescription: string;
  eyebrow: string;
  titleStart: string;
  titleEmphasis: string;
  intro: string;
  bullets: Array<{ title: string; text: string }>;
  steps: string[];
  faqs: Array<{ question: string; answer: string }>;
  /** The tool this job opens, or the workspace when unset. */
  tool?: ToolId;
  ctaLabel: string;
};

export const JOBS: Record<string, Job> = {
  "fill-pdf-form": {
    slug: "fill-pdf-form",
    metaTitle: "Fill Out a PDF Form Online — Free, No Account",
    metaDescription:
      "Type into a PDF form's own fields, right where they sit on the page. Checkboxes, dropdowns and radio buttons included — then download the filled PDF.",
    eyebrow: "Fillable forms",
    titleStart: "Fill out a PDF form",
    titleEmphasis: "online.",
    intro:
      "Open the form and its fields appear where they were drawn on the page — type, tick and choose in place, then download the filled PDF with the form intact.",
    bullets: [
      { title: "Fields on the page", text: "Text boxes, checkboxes, dropdowns and radio buttons are drawn where the form puts them. No hunting through a list of field names." },
      { title: "The form stays a form", text: "Values are written into the PDF's own fields, so the result opens filled in any reader — and can be filled further." },
      { title: "No fields? No problem", text: "If a form has no fillable fields, build them with Create Fillable Form, or open it in the workspace and type anywhere." },
    ],
    steps: ["Choose your PDF form.", "Fill the fields on the page — the list below the page stays in sync.", "Download the filled PDF, or share it to your apps."],
    faqs: [
      { question: "Do I need an account or Acrobat?", answer: "No. The form is filled in your browser and the finished PDF is yours to download or share." },
      { question: "The PDF has no fillable fields. What now?", answer: "Use Create Fillable Form to place fields on it first, or open it in the workspace editor to type directly on the page." },
      { question: "Is anything uploaded?", answer: "No. Filling runs in your browser; the file never leaves your device unless you share it yourself." },
    ],
    tool: "fillform",
    ctaLabel: "Fill a form now",
  },
  "create-fillable-form": {
    slug: "create-fillable-form",
    metaTitle: "Create a Fillable PDF Form Online — Free",
    metaDescription:
      "Turn any PDF into a fillable form: click to place text, checkbox, dropdown, date and signature fields, drag them into place, and export a form anyone can type into.",
    eyebrow: "Form builder",
    titleStart: "Turn any PDF into a fillable form.",
    titleEmphasis: "Click. Place. Send.",
    intro:
      "Take a static PDF — a printed application, a scanned agreement — and click fields onto it. The result is a real fillable PDF with named fields that any reader can complete.",
    bullets: [
      { title: "Click to place, drag to move", text: "Text, checkbox, dropdown, date and signature fields land where you click and drag where they belong." },
      { title: "Name them properly", text: "Every field gets a data name and a label, and can be marked required — so collected answers stay organised." },
      { title: "Real AcroForm fields", text: "The export carries genuine form fields, not pictures of boxes. Readers open it ready to type. Save the result as a template and reuse it — or bulk-fill it from a spreadsheet." },
    ],
    steps: ["Choose a PDF.", "Click the page to place fields; set names, choices and required flags.", "Export the fillable PDF and send it anywhere."],
    faqs: [
      { question: "What does a signature field do?", answer: "It takes a typed name, which any reader accepts as the signature line's text. For a drawn signature image, use the Sign tool afterwards." },
      { question: "Does creating fields remove existing ones?", answer: "No. Fields already in the PDF stay; the new ones are added alongside, with names kept unique automatically." },
      { question: "Can people fill it on their phone?", answer: "Yes — real form fields work in phone PDF readers, and the file is a normal PDF to email or share." },
    ],
    tool: "createform",
    ctaLabel: "Build a fillable form",
  },
  "sign-pdf": {
    slug: "sign-pdf",
    metaTitle: "Sign a PDF Online — Draw Your Signature, Free",
    metaDescription:
      "Draw your signature in the browser and stamp it onto a PDF or picture, then download or share the signed file. No account, no upload.",
    eyebrow: "E-sign",
    titleStart: "Sign a PDF",
    titleEmphasis: "in seconds.",
    intro:
      "Draw your signature with a mouse, finger or pen, and stamp it onto the first page of your PDF — then download the signed copy or share it straight to your apps.",
    bullets: [
      { title: "Draw it your way", text: "A simple pad in the browser — mouse, touchpad, finger or pen. Clear it and redraw until it looks like you." },
      { title: "A signature already in the document?", text: "DocUnfold's AI can find an existing signature in any document and change its name, style or size in place — try “change the signature to a new name” in the workspace." },
      { title: "Download or share", text: "The signed PDF downloads to your device, or goes to the app you pick. Nothing is uploaded to make it." },
    ],
    steps: ["Choose the PDF or picture.", "Draw your signature in the pad.", "Run the tool, then download or share the signed file."],
    faqs: [
      { question: "Is this legally binding remote signing?", answer: "The stamp is a signature image, like signing paper and keeping the copy. Sending documents out for witnessed, audited signature is on the roadmap — the workspace editor will announce it when it lands." },
      { question: "Can I sign a JPG or PNG?", answer: "Yes. The Sign tool takes pictures as well as PDFs and gives the signed picture back." },
      { question: "Do I need an account?", answer: "No. Drawing and signing happen in your browser." },
    ],
    tool: "esign",
    ctaLabel: "Sign a document",
  },
  "pdf-to-word": {
    slug: "pdf-to-word",
    metaTitle: "PDF to Word Converter — Edit First, Then Export DOCX",
    metaDescription:
      "Convert a PDF to an editable Word document — or fix the words in the workspace first, then export a clean reflow. Also TXT, Markdown, CSV and PowerPoint.",
    eyebrow: "Convert",
    titleStart: "PDF to Word,",
    titleEmphasis: "without the mess.",
    intro:
      "Export a clean, reflowable Word document from a PDF — headings, bullet points and paragraphs kept simple. Better still, fix the wording in the workspace first, then convert the corrected text.",
    bullets: [
      { title: "A clean reflow, not a photocopy", text: "The DOCX is made to be edited in Word: real paragraphs and lists, simple headings — not a scanned page pretending to be text." },
      { title: "Edit before you convert", text: "Open the PDF in the workspace, correct typos and let AI polish, then export. The conversion carries your fixes." },
      { title: "Other exits too", text: "Markdown, plain text, CSV rows, a slide deck, or pages as JPG/PNG — all from the same tools page." },
    ],
    steps: ["Choose your PDF (optionally edit it in the workspace first).", "Run PDF to Word.", "Download the .docx and carry on in Word."],
    faqs: [
      { question: "Will the Word file look exactly like the PDF?", answer: "No — and that is deliberate. A pixel-copy Word file is miserable to edit. DocUnfold exports a clean reflow; take the PDF export when you need the layout preserved exactly." },
      { question: "Can a scanned PDF become Word?", answer: "Yes. Scanned pages are read by text recognition in your browser, then exported like any other text. Check the reading before you rely on it." },
      { question: "Is there a file limit?", answer: "Tools accept files up to 25 MB; the workspace editor handles PDFs up to 40 pages and 12 MB." },
    ],
    tool: "pdf2word",
    ctaLabel: "Convert to Word",
  },
  "compress-pdf": {
    slug: "compress-pdf",
    metaTitle: "Compress a PDF Online — Free, In Your Browser",
    metaDescription:
      "Shrink a PDF without uploading it: pages re-render smaller — and if a file is already too small for that to help, its insides are trimmed instead of rasterised.",
    eyebrow: "Optimize",
    titleStart: "Compress a PDF,",
    titleEmphasis: "honestly.",
    intro:
      "This tool re-renders pages at a smaller size to cut the file down. If a PDF is already too small for that to shrink it, it trims the file's insides instead — and tells you, rather than quietly turning your text into pictures.",
    bullets: [
      { title: "An honest result", text: "If compressing would make the file bigger, you get the trimmed original instead, with a note explaining why." },
      { title: "Runs in your browser", text: "Your file is never uploaded to a compression queue. What you download is what your device made." },
      { title: "Want text unselectable?", text: "Flatten turns pages into pictures so text can't be copied out — a different job, one click away." },
    ],
    steps: ["Choose a PDF.", "Run Compress PDF.", "Download the smaller file — its size is shown before you do."],
    faqs: [
      { question: "Will quality drop?", answer: "Re-rendering at a smaller size trades some sharpness for bytes. For text documents the difference is usually invisible; for photo-heavy pages, compare the result before sending it." },
      { question: "Why didn't my file shrink?", answer: "Small, already-optimised PDFs have nothing to give. The tool falls back to trimming and says so, instead of pretending." },
    ],
    tool: "compress",
    ctaLabel: "Compress a PDF",
  },
  "edit-scanned-pdf": {
    slug: "edit-scanned-pdf",
    metaTitle: "Edit a Scanned PDF or Photo — Change the Words on the Page",
    metaDescription:
      "DocUnfold reads the words in a scan or photo and lets you edit them in place, in a matching font — names, prices, dates, even the signature. Then export as PDF or picture.",
    eyebrow: "Scans & photos",
    titleStart: "Edit a scanned PDF",
    titleEmphasis: "like a document.",
    intro:
      "Drop in a photo or scan — a licence, a letter, a form. DocUnfold reads every printed line into editable text, matches each font by how the letters look, and lets you type over the words right on the page.",
    bullets: [
      { title: "Every line becomes editable", text: "Names, addresses, prices and fine print are read as text blocks sitting where they were printed. Click a line and type." },
      { title: "Matching fonts from letter shapes", text: "No font file exists inside a picture, so DocUnfold compares your letter shapes with 62 open families and picks the closest — change it any time." },
      { title: "Signatures included", text: "Ask the AI to change, restyle or remove the signature in any document — the label next to it is left alone." },
    ],
    steps: ["Drop the PDF, JPG or PNG into the workspace.", "Click any line to type, or describe the edit for AI.", "Export back as a picture, or as a PDF."],
    faqs: [
      { question: "How accurate is the reading?", answer: "Clear printed text reads well; handwriting and busy photos read poorly, and recognition works in English. The editor says so when it opens a picture — check the words before you rely on them." },
      { question: "What happens to the parts I don't edit?", answer: "They stay exactly as printed — guilloche patterns, photos and all. Only the words you change are painted out and set again." },
      { question: "Which files work?", answer: "PDFs up to 40 pages and images up to 12 MB. Scanned pages read up to 20 per file." },
    ],
    ctaLabel: "Open the workspace",
  },
};

export function JobLanding({ job }: { job: Job }) {
  const cta = job.tool ? toolHref(job.tool) : "/workspace";
  const related = Object.values(JOBS).filter((each) => each.slug !== job.slug);
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="sticky top-0 z-40 border-b border-ink/10 bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8">
          <Brand />
          <nav className="hidden items-center gap-6 text-sm text-soft md:flex" aria-label="Main">
            <Link href="/" className="hover:text-ink">Home</Link>
            <Link href="/workspace" className="hover:text-ink">Workspace</Link>
            <Link href="/tools" className="hover:text-ink">Tools</Link>
          </nav>
          <Link href="/workspace" className="inline-flex h-10 items-center rounded-full bg-ink px-4 text-sm font-medium text-paper hover:bg-flame">
            Open workspace
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-14 sm:px-8 sm:py-20">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-flame">{job.eyebrow}</p>
        <h1 className="mt-4 max-w-3xl font-serif text-[clamp(2.4rem,5.5vw,4.2rem)] leading-[1.02] tracking-[-0.03em]">
          {job.titleStart} <em className="italic text-flame">{job.titleEmphasis}</em>
        </h1>
        <p className="mt-5 max-w-2xl text-[16.5px] leading-[1.7] text-soft">{job.intro}</p>

        <div className="mt-8 flex flex-wrap items-center gap-4">
          <Link
            href={cta}
            className="group inline-flex h-12 items-center gap-2 rounded-full bg-ink px-6 text-sm font-semibold text-paper hover:bg-flame"
          >
            {job.ctaLabel}
            <Icon name="arrow-out.webp" size={17} className="transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </Link>
          <p className="flex items-center gap-1.5 text-sm text-soft">
            <Icon name="check.webp" size={16} className="text-flame" />
            No account needed · Free to use
          </p>
        </div>

        <div className="mt-14 grid gap-3 sm:grid-cols-3">
          {job.bullets.map((bullet, index) => (
            <article key={bullet.title} className="rounded-[24px] border border-ink/10 bg-paper-3 p-5">
              <p className="font-mono text-[11px] font-semibold text-flame">0{index + 1}</p>
              <h2 className="mt-2.5 font-serif text-[1.35rem] leading-tight">{bullet.title}</h2>
              <p className="mt-2 text-sm leading-6 text-soft">{bullet.text}</p>
            </article>
          ))}
        </div>

        <h2 className="mt-16 font-serif text-[2rem] leading-tight tracking-[-0.02em]">How it works</h2>
        <ol className="mt-5 grid gap-3 md:grid-cols-3">
          {job.steps.map((step, index) => (
            <li key={step} className="flex gap-3 rounded-[24px] border border-ink/10 bg-paper-3 p-5">
              <span className="font-serif text-[1.6rem] italic leading-none text-flame">{index + 1}</span>
              <p className="text-sm leading-6 text-ink/85">{step}</p>
            </li>
          ))}
        </ol>

        <h2 className="mt-16 font-serif text-[2rem] leading-tight tracking-[-0.02em]">Straight answers</h2>
        <div className="mt-5 divide-y divide-ink/10 border-y border-ink/10">
          {job.faqs.map((faq) => (
            <details key={faq.question} name="job-faq" className="group py-5">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4 font-serif text-[1.25rem] leading-snug">
                {faq.question}
                <span aria-hidden="true" className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-ink/5 group-open:hidden">
                  <Icon name="plus.webp" size={15} />
                </span>
                <span aria-hidden="true" className="hidden h-7 w-7 flex-none items-center justify-center rounded-full bg-ink/5 group-open:flex">
                  <Icon name="minus.webp" size={15} />
                </span>
              </summary>
              <p className="mt-2.5 max-w-2xl text-[15px] leading-[1.75] text-soft">{faq.answer}</p>
            </details>
          ))}
        </div>

        <div className="mt-10 flex flex-wrap items-center gap-2">
          <Link href={cta} className="inline-flex h-11 items-center gap-2 rounded-full bg-flame px-5 text-sm font-semibold text-white hover:bg-ink">
            {job.ctaLabel}
            <Icon name="arrow-right.webp" size={16} />
          </Link>
          <span className="ml-1 text-sm text-soft">or jump to another job:</span>
          {related.map((each) => (
            <Link
              key={each.slug}
              href={`/${each.slug}`}
              className="rounded-full border border-ink/15 bg-paper-3 px-3 py-1.5 text-[13px] text-ink/80 transition-colors hover:border-flame hover:text-flame"
            >
              {each.eyebrow}
            </Link>
          ))}
        </div>
      </main>

      <footer className="border-t border-ink/10">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-soft sm:px-8">
          <p>© 2026 DocUnfold. Edit first, convert second.</p>
          <p className="flex gap-4">
            <Link href="/" className="hover:text-ink">Home</Link>
            <Link href="/tools" className="hover:text-ink">All tools</Link>
            <Link href="/workspace" className="hover:text-ink">Workspace</Link>
            <Link href="/#pricing" className="hover:text-ink">Pricing</Link>
          </p>
        </div>
      </footer>
    </div>
  );
}
