import Link from "next/link";
import { ArrowRight, ArrowUpRight, Check, Upload } from "lucide-react";
import { CompareSlider } from "@/components/home/CompareSlider";
import { displayFont, monoFont, uiFont } from "@/components/home/fonts";
import { LiveDemo } from "@/components/home/LiveDemo";
import { ChoosePdfButton, OpenPdfProvider } from "@/components/home/OpenPdf";
import { Faq, FinalCta, HowItWorks, SectionHeading, SiteFooter } from "@/components/home/sections";
import { SiteHeader } from "@/components/home/SiteHeader";
import { Spotlight } from "@/components/home/Spotlight";
import { ToolExplorer } from "@/components/home/ToolExplorer";
import { Toolkit } from "@/components/home/Toolkit";
import { cn } from "@/lib/format";
import { TOOLS } from "@/lib/tools/catalog";
import "@/components/home/home.css";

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

/** Wraps one headline word so it rises into place on load. */
function Rise({ delay, className, children }: { delay: number; className?: string; children: string }) {
  return (
    <span
      className={cn("hp-rise inline-block", className)}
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
        "hp overflow-x-clip",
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
              <div className="hp-grid absolute inset-0" />
              <div className="absolute left-1/2 top-24 h-[34rem] w-[56rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(241,216,121,0.55),transparent)]" />
              <div className="absolute -right-40 top-[28rem] h-[30rem] w-[30rem] rounded-full bg-[radial-gradient(closest-side,rgba(200,71,31,0.18),transparent)]" />
              <div className="absolute -left-40 top-[40rem] h-[30rem] w-[30rem] rounded-full bg-[radial-gradient(closest-side,rgba(37,64,47,0.14),transparent)]" />
            </div>

            <div className="relative mx-auto max-w-6xl px-5 pt-14 text-center sm:px-8 sm:pt-20">
              <p className="inline-flex items-center gap-2 rounded-full border border-ink/12 bg-paper-3/80 py-1.5 pl-1.5 pr-4 text-[12.5px] text-soft">
                <span className="rounded-full bg-ink px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-butter">
                  PDF editor
                </span>
                Editing built in. No account, no API key.
              </p>

              <h1 className="hp-display mt-8 text-[clamp(4rem,12.5vw,10rem)] leading-[0.86] tracking-[-0.03em] text-ink">
                <Rise delay={0.05}>Don’t</Rise> <Rise delay={0.12}>just</Rise>{" "}
                <br className="sm:hidden" />
                <Rise delay={0.19}>convert</Rise> <Rise delay={0.26}>it.</Rise>
                <br />
                <span className="relative inline-block italic text-flame">
                  <Rise delay={0.4} className="pr-[0.06em]">Edit it.</Rise>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 300 24"
                    preserveAspectRatio="none"
                    className="absolute -bottom-[0.06em] left-0 h-[0.17em] w-full overflow-visible text-ink"
                  >
                    <path
                      className="hp-stroke"
                      pathLength={1}
                      d="M4 17C62 8 150 4 230 8c26 1.4 46 3 66 6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
              </h1>

              <p className="text-balance mx-auto mt-9 max-w-2xl text-[17px] leading-[1.7] text-soft sm:text-[19px]">
                Unfold turns PDFs and pictures into living pages. Click a
                paragraph, say what should change, and it’s set again in the
                matching font.
              </p>

              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <ChoosePdfButton className="group inline-flex h-14 w-full items-center justify-center gap-2.5 rounded-full bg-ink px-8 text-[15.5px] font-medium text-paper shadow-[0_18px_34px_-18px_rgba(22,33,28,0.8)] transition-[background-color,transform] hover:-translate-y-0.5 hover:bg-flame sm:w-auto">
                  <Upload className="h-[18px] w-[18px]" aria-hidden="true" />
                  Open your file
                </ChoosePdfButton>
                <Link
                  href="/workspace?sample=1"
                  className="group inline-flex h-14 w-full items-center justify-center gap-2.5 rounded-full border border-ink/20 bg-paper-3/70 px-8 text-[15.5px] font-medium text-ink transition-colors hover:border-ink/60 hover:bg-paper-3 sm:w-auto"
                >
                  Try the sample brief
                  <ArrowRight
                    className="h-4 w-4 text-flame transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </Link>
              </div>

              <p className="mt-5 text-[12.5px] text-soft">
                <span className="hidden sm:inline">Or drop it anywhere on this page. </span>
                PDF, JPEG, or PNG, up to 12 MB.
              </p>
            </div>

            <div id="demo" className="relative mx-auto mt-16 max-w-6xl scroll-mt-24 px-3 pb-20 sm:px-6 sm:pb-28">
              <p className="mb-4 flex items-center justify-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.2em] text-soft">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-flame" aria-hidden="true" />
                Live demo. Go on, edit this page.
              </p>
              <LiveDemo />
            </div>
          </section>

          {/* Numbers */}
          <section aria-label="Unfold in numbers" className="border-y border-ink/10 bg-paper-3/70">
            <dl className="mx-auto grid max-w-6xl grid-cols-2 px-5 sm:px-8 md:grid-cols-4">
              {STATS.map(([value, label]) => (
                <div key={label} className="flex flex-col-reverse items-center py-8 text-center">
                  <dt className="mt-1 font-mono text-[10.5px] uppercase tracking-[0.18em] text-soft">
                    {label}
                  </dt>
                  <dd className="hp-display text-[3.6rem] leading-none text-ink sm:text-[4.4rem]">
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
                title={<>Most converters end where the work <em>starts.</em></>}
              >
                Getting a PDF into another format is table stakes. The hard part
                is changing what it says without breaking how it looks. Unfold
                treats the page as the workspace.
              </SectionHeading>

              <div className="mt-14 grid items-center gap-10 lg:grid-cols-[1.25fr_0.75fr] lg:gap-16">
                <div className="hp-reveal">
                  <CompareSlider />
                </div>
                <ul className="space-y-8">
                  {DIFFERENCES.map(([name, text]) => (
                    <li key={name} className="hp-reveal flex gap-4">
                      <span className="mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-full bg-ink text-butter">
                        <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
                      </span>
                      <div>
                        <h3 className="text-[16px] font-semibold tracking-tight text-ink">{name}</h3>
                        <p className="mt-1.5 text-[14.5px] leading-[1.7] text-soft">{text}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          {/* Editor features */}
          <section id="toolkit" className="scroll-mt-20 border-y border-ink/10 bg-paper-2/60">
            <div className="mx-auto max-w-7xl px-5 py-24 sm:px-8 sm:py-32">
              <SectionHeading
                eyebrow="The editor"
                title={<>One quiet workspace for the whole <em>messy</em> job.</>}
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
                title={<>{TOOLS.length} tools for everything <em>around</em> the edit.</>}
              >
                Merge, split, sign, compress and convert. They run in your
                browser, except Share, which saves to your workspace.
              </SectionHeading>
              <Spotlight className="mt-12">
                <ToolExplorer />
              </Spotlight>
              <Link
                href="/tools"
                className="group mt-8 inline-flex items-center gap-2 text-sm font-medium text-ink underline decoration-flame decoration-2 underline-offset-4 hover:text-flame"
              >
                Open the tools page
                <ArrowUpRight
                  className="h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </Link>
            </div>
          </section>

          {/* How it works */}
          <section id="how" className="scroll-mt-20 border-t border-ink/10">
            <div className="mx-auto max-w-7xl px-5 py-24 sm:px-8 sm:py-32">
              <SectionHeading
                eyebrow="How it works"
                title={<>From flat file to finished thought in <em>three</em> moves.</>}
              />
              <HowItWorks />
            </div>
          </section>

          {/* FAQ */}
          <section id="faq" className="scroll-mt-20 border-t border-ink/10 bg-paper-3/70">
            <div className="mx-auto grid max-w-7xl gap-12 px-5 py-24 sm:px-8 sm:py-32 lg:grid-cols-[0.75fr_1.25fr] lg:gap-20">
              <div>
                <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-flame">
                  Straight answers
                </p>
                <h2 className="hp-display text-balance mt-5 text-[clamp(2.6rem,5vw,4.2rem)] leading-[0.98] text-ink">
                  The bits people ask before they <em>upload.</em>
                </h2>
              </div>
              <Faq />
            </div>
          </section>

          <section className="bg-paper-3/70 px-3 pb-20 sm:px-6">
            <FinalCta />
          </section>
        </main>

        <SiteFooter />
      </OpenPdfProvider>
    </div>
  );
}
