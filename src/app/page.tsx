import type { Viewport } from "next";
import Link from "next/link";
import { CommandBar } from "@/components/home/CommandBar";
import { Icon } from "@/components/Icon";
import { displayFont, monoFont, uiFont } from "@/components/home/fonts";
import { LiveDemo } from "@/components/home/LiveDemo";
import { OpenPdfProvider } from "@/components/home/OpenPdf";
import { Faq, FinalCta, HowItWorks, SectionHeading, SiteFooter } from "@/components/home/sections";
import { SiteHeader } from "@/components/home/SiteHeader";
import { Spotlight } from "@/components/home/Spotlight";
import { ToolExplorer } from "@/components/home/ToolExplorer";
import { Toolkit } from "@/components/home/Toolkit";
import { cn } from "@/lib/format";
import { TOOLS } from "@/lib/tools/catalog";
import "@/components/home/home.css";

// Colours the browser bar to match the dark page.
export const viewport: Viewport = { themeColor: "#0c1310" };

const STATS = [
  [String(TOOLS.length), "browser tools"],
  ["6", "export formats"],
  ["60", "steps of undo"],
  ["0", "accounts needed"],
];

const DIFFERENCES = [
  ["Keeps the page you designed.", "Edits are painted into the existing layout, block by block."],
  ["Gives you paragraphs, not soup.", "Edits use the document’s own fonts, or the closest match, in its colours."],
  ["Takes instruction.", "“Tighten this paragraph.” “Make it more formal.” It happens in place."],
  ["Remembers the thread.", "Undo, snapshots, and version history are built into the workspace."],
];

const TRUST = [
  ["sparkles.webp", "Only the words go to AI", "Drafting receives the text in scope — never the raw file."],
  ["folder.webp", "Your browser does the work", "Tools process files on your device, not on a server queue."],
  ["history.webp", "Nothing is lost quietly", "Undo, snapshots and version history keep every pass recoverable."],
  ["files.webp", "No account needed", "Open a file and work. There is nothing to sign up for."],
] as const;

/** Wraps one headline word so it rises into place on load. */
function Rise({ delay, children }: { delay: number; children: string }) {
  return (
    <span
      className="hp-rise inline-block"
      style={{ "--delay": `${delay}s` } as React.CSSProperties}
    >
      {children}
    </span>
  );
}

export default function HomePage() {
  return (
    <div
      className={cn(
        "hp overflow-x-clip bg-night text-paper",
        displayFont.variable,
        uiFont.variable,
        monoFont.variable,
      )}
    >
      <OpenPdfProvider>
        <SiteHeader />

        <main>
          {/* Hero */}
          <section className="relative -mt-[68px] pt-[68px]">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
              <div className="absolute left-1/2 top-[-22rem] h-[46rem] w-[80rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(200,71,31,0.34),transparent)]" />
              <div className="absolute right-[-14rem] top-[18rem] h-[40rem] w-[40rem] rounded-full bg-[radial-gradient(closest-side,rgba(241,216,121,0.15),transparent)]" />
              <div className="absolute left-[-16rem] top-[22rem] h-[42rem] w-[42rem] rounded-full bg-[radial-gradient(closest-side,rgba(58,128,98,0.3),transparent)]" />
              <div className="hp-grid absolute inset-0" />
            </div>

            <div className="relative mx-auto max-w-6xl px-5 pt-12 text-center sm:px-8 sm:pt-16">
              <p className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] py-1.5 pl-2 pr-4 text-[12.5px] text-paper/75">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 font-medium text-paper">
                  <Icon name="sparkles.webp" size={14} />
                  AI document editor
                </span>
                No account needed
              </p>

              <h1 className="mx-auto mt-6 max-w-4xl text-[clamp(2.7rem,6.6vw,5.6rem)] font-semibold leading-[1.02] tracking-[-0.045em]">
                <Rise delay={0.05}>Edit</Rise> <Rise delay={0.11}>any</Rise>{" "}
                <Rise delay={0.17}>document</Rise>
                <br />
                <span
                  className="hp-rise hp-display hp-gradient inline-block text-[1.14em] italic tracking-[-0.02em]"
                  style={{ "--delay": "0.3s" } as React.CSSProperties}
                >
                  just by asking.
                </span>
              </h1>

              <p className="text-balance mx-auto mt-5 max-w-xl text-[16.5px] leading-[1.65] text-paper/65">
                Drop in a PDF or a photo and say what should change. DocUnfold
                rewrites it right on the page, in matching fonts.
              </p>

              <div className="mt-8">
                <CommandBar />
              </div>
            </div>

            <div id="demo" className="relative mx-auto mt-14 max-w-6xl scroll-mt-24 px-3 pb-20 sm:px-6 sm:pb-28">
              <p className="mb-4 flex items-center justify-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.2em] text-paper/60">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-flame-2" aria-hidden="true" />
                Live demo. Go on, edit this page.
              </p>
              <LiveDemo />
            </div>
          </section>

          {/* Numbers */}
          <section aria-label="DocUnfold in numbers" className="border-y border-white/10 bg-white/[0.025]">
            <dl className="mx-auto grid max-w-6xl grid-cols-2 px-5 sm:px-8 md:grid-cols-4">
              {STATS.map(([value, label]) => (
                <div key={label} className="flex flex-col-reverse items-center py-8 text-center">
                  <dt className="mt-1 font-mono text-[10.5px] uppercase tracking-[0.18em] text-paper/55">
                    {label}
                  </dt>
                  <dd className="hp-display text-[3.6rem] leading-none text-paper sm:text-[4.4rem]">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {/* Why */}
          <section id="why" className="scroll-mt-20">
            <div className="mx-auto max-w-7xl px-5 py-24 sm:px-8 sm:py-32">
              <SectionHeading
                eyebrow="Why another converter?"
                title={<>Most converters end where the work <em className="hp-gradient">starts.</em></>}
              >
                Getting a PDF into another format is table stakes. The hard part
                is changing what it says without breaking how it looks. DocUnfold
                treats the page as the workspace.
              </SectionHeading>

              <div className="mt-14">
                <ul className="grid gap-8 sm:grid-cols-2 sm:gap-x-10">
                  {DIFFERENCES.map(([name, text]) => (
                    <li key={name} className="hp-reveal flex gap-4">
                      <Icon name="check.webp" size={28} className="mt-0.5" />
                      <div>
                        <h3 className="text-[16px] font-semibold tracking-tight text-paper">{name}</h3>
                        <p className="mt-1.5 text-[14.5px] leading-[1.7] text-paper/60">{text}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          {/* Editor features */}
          <section id="toolkit" className="scroll-mt-20 border-y border-white/10 bg-white/[0.02]">
            <div className="mx-auto max-w-7xl px-5 py-24 sm:px-8 sm:py-32">
              <SectionHeading
                eyebrow="The editor"
                title={<>One quiet workspace for the whole <em className="hp-gradient">messy</em> job.</>}
              >
                Upload, edit, direct, export. No conversion conveyor belt and no
                reformatting in Word before the real work begins.
              </SectionHeading>
              <div className="mt-14">
                <Toolkit />
              </div>
            </div>
          </section>

          {/* Tools */}
          <section id="tools" className="scroll-mt-20">
            <div className="mx-auto max-w-7xl px-5 py-24 sm:px-8 sm:py-32">
              <SectionHeading
                eyebrow="PDF tools"
                title={<>{TOOLS.length} tools for everything <em className="hp-gradient">around</em> the edit.</>}
              >
                Merge, split, sign, compress and convert. They run in your
                browser, and every result has a Share button.
              </SectionHeading>
              <Spotlight className="mt-12">
                <ToolExplorer />
              </Spotlight>
              <Link
                href="/tools"
                className="group mt-8 inline-flex items-center gap-2 text-sm font-medium text-paper underline decoration-flame-2 decoration-2 underline-offset-4 hover:text-butter"
              >
                Open the tools page
                <Icon name="arrow-out.webp" size={18} className="transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
              </Link>
              <div className="mt-7 flex flex-wrap items-center gap-2">
                <span className="text-sm text-paper/55">Popular jobs:</span>
                {[
                  ["Fill out a PDF form", "/fill-pdf-form"],
                  ["Create a fillable form", "/create-fillable-form"],
                  ["Sign a PDF", "/sign-pdf"],
                  ["Edit a scanned PDF", "/edit-scanned-pdf"],
                  ["PDF to Word", "/pdf-to-word"],
                  ["Compress a PDF", "/compress-pdf"],
                ].map(([label, href]) => (
                  <Link
                    key={href}
                    href={href}
                    className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-[13px] text-paper/80 transition-colors hover:border-butter hover:text-butter"
                  >
                    {label}
                  </Link>
                ))}
              </div>
            </div>
          </section>

          {/* How it works */}
          <section id="how" className="scroll-mt-20 border-t border-white/10">
            <div className="mx-auto max-w-7xl px-5 py-24 sm:px-8 sm:py-32">
              <SectionHeading
                eyebrow="How it works"
                title={<>From flat file to finished thought in <em className="hp-gradient">three</em> moves.</>}
              />
              <HowItWorks />
            </div>
          </section>

          {/* Pricing */}
          <section id="pricing" className="scroll-mt-20 border-t border-white/10">
            <div className="mx-auto max-w-7xl px-5 py-24 sm:px-8 sm:py-32">
              <SectionHeading
                eyebrow="Pricing"
                title={<>Free in your browser. <em className="hp-gradient">Really.</em></>}
              >
                Fillable forms, snapshots, undo and every tool on this page are
                included — the features other PDF sites keep behind a
                subscription. No account, no card, nothing to install.
              </SectionHeading>

              <div className="mt-14 grid gap-4 lg:grid-cols-2">
                <article className="hp-reveal rounded-[28px] border border-butter/40 bg-night-2 p-6 sm:p-8">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-paper/55">DocUnfold</p>
                    <span className="rounded-full bg-butter px-3 py-1 text-xs font-semibold text-ink">Free</span>
                  </div>
                  <p className="mt-5 flex items-baseline gap-3">
                    <span className="hp-display text-[3.4rem] leading-none text-paper">$0</span>
                    <span className="text-sm text-paper/60">forever, in your browser</span>
                  </p>
                  <ul className="mt-6 space-y-3 text-[14.5px] leading-[1.65] text-paper/70">
                    <li className="flex gap-2.5"><Icon name="check.webp" size={18} className="mt-0.5 flex-none text-butter" />{TOOLS.length} tools — merge, split, convert, sign, compress and more</li>
                    <li className="flex gap-2.5"><Icon name="check.webp" size={18} className="mt-0.5 flex-none text-butter" />Workspace editor with 60 steps of undo and snapshots</li>
                    <li className="flex gap-2.5"><Icon name="check.webp" size={18} className="mt-0.5 flex-none text-butter" />Create and fill PDF forms, right on the page</li>
                    <li className="flex gap-2.5"><Icon name="check.webp" size={18} className="mt-0.5 flex-none text-butter" />Included AI tools — polish, tone, shorten, replace</li>
                    <li className="flex gap-2.5"><Icon name="check.webp" size={18} className="mt-0.5 flex-none text-butter" />Your files are processed in your browser, where the tool allows</li>
                  </ul>
                  <Link
                    href="/workspace"
                    className="group mt-8 inline-flex h-11 items-center gap-2 rounded-full bg-butter px-5 text-sm font-semibold text-ink transition-[filter] hover:brightness-110"
                  >
                    Open the workspace
                    <Icon name="arrow-out.webp" size={16} className="transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                  </Link>
                </article>

                <article className="hp-reveal rounded-[28px] border border-white/10 bg-white/[0.02] p-6 sm:p-8">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-paper/55">On the roadmap</p>
                    <span className="rounded-full border border-white/20 px-3 py-1 text-xs font-medium text-paper/75">In development</span>
                  </div>
                  <p className="mt-5 flex items-baseline gap-3">
                    <span className="hp-display text-[3.4rem] leading-none text-paper">Next</span>
                    <span className="text-sm text-paper/60">for teams that send paperwork out</span>
                  </p>
                  <ul className="mt-6 space-y-3 text-[14.5px] leading-[1.65] text-paper/70">
                    <li className="flex gap-2.5"><Icon name="next.webp" size={18} className="mt-0.5 flex-none text-flame-2" />Send a document for signature — recipients, signing order and an audit trail</li>
                    <li className="flex gap-2.5"><Icon name="next.webp" size={18} className="mt-0.5 flex-none text-flame-2" />Hosted form links that collect answers into a spreadsheet</li>
                    <li className="flex gap-2.5"><Icon name="next.webp" size={18} className="mt-0.5 flex-none text-flame-2" />Reusable templates, ready to pre-fill</li>
                    <li className="flex gap-2.5"><Icon name="next.webp" size={18} className="mt-0.5 flex-none text-flame-2" />Cloud sync across your devices, with an optional account</li>
                  </ul>
                  <p className="mt-8 text-sm leading-6 text-paper/55">
                    When these land, the editor will say so. Everything that exists today is free above.
                  </p>
                </article>
              </div>

              <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {TRUST.map(([icon, name, text]) => (
                  <li key={name} className="hp-reveal rounded-[28px] border border-white/10 bg-night-2 p-6">
                    <Icon name={icon} size={26} className="text-butter" />
                    <h3 className="mt-4 text-[15px] font-semibold tracking-tight text-paper">{name}</h3>
                    <p className="mt-1.5 text-[13.5px] leading-[1.65] text-paper/60">{text}</p>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* FAQ */}
          <section id="faq" className="scroll-mt-20 border-t border-white/10 bg-white/[0.02]">
            <div className="mx-auto grid max-w-7xl gap-12 px-5 py-24 sm:px-8 sm:py-32 lg:grid-cols-[0.75fr_1.25fr] lg:gap-20">
              <div>
                <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-flame-2">
                  Straight answers
                </p>
                <h2 className="hp-display text-balance mt-5 text-[clamp(2.6rem,5vw,4.2rem)] leading-[0.98] text-paper">
                  The bits people ask before they <em className="hp-gradient">upload.</em>
                </h2>
              </div>
              <Faq />
            </div>
          </section>

          <section className="px-3 py-20 sm:px-6">
            <FinalCta />
          </section>
        </main>

        <SiteFooter />
      </OpenPdfProvider>
    </div>
  );
}
