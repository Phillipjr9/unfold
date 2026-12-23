import { Icon } from "@/components/Icon";
import { Spotlight } from "./Spotlight";

const card =
  "hp-spot hp-reveal flex flex-col overflow-hidden rounded-[28px] border p-6 sm:p-8";
const lightCard = `${card} card-shadow border-ink/10 bg-paper-3`;
const title = "hp-display text-[2rem] leading-[1.02] sm:text-[2.35rem]";
const body = "mt-3 text-[14.5px] leading-[1.7]";

const HISTORY = [
  ["Imported from PDF", "The original"],
  ["AI · tightened summary", "2 blocks changed"],
  ["Manual snapshot", "Yours to keep"],
];

const FORMATS = [
  ["PDF", "Layout kept", "file-pdf.svg", "-rotate-[9deg]"],
  ["DOCX", "Word", "file-word.svg", "-rotate-3"],
  ["MD", "Headings", "file-md.svg", "rotate-3"],
  ["TXT", "Plain", "file-txt.svg", "rotate-[9deg]"],
];

const PAGE_TOOLS = [
  ["page-add.webp", "Add"],
  ["duplicate.webp", "Duplicate"],
  ["shuffle.webp", "Move"],
  ["trash.webp", "Delete"],
] as const;

export function Toolkit() {
  return (
    <Spotlight className="grid gap-4 lg:grid-cols-6">
      <article className={`${lightCard} lg:col-span-4`}>
        <h3 className={title}>Click a line. Type.</h3>
        <p className={`${body} max-w-md text-soft`}>
          Unfold reads your PDF or picture into editable paragraphs that sit
          where they did on the page, in matching fonts. Type over them, or add
          new text anywhere.
        </p>
        <div
          aria-hidden="true"
          className="dot-grid mt-7 flex-1 rounded-2xl bg-paper-2 px-4 pt-6 sm:px-10"
        >
          <div className="document-shadow mx-auto max-w-md rounded-t-[3px] bg-[#fffdf8] px-5 pb-8 pt-5 sm:px-7">
            <div className="h-2 w-28 rounded-full bg-ink/75" />
            <div className="mt-4 space-y-2">
              <div className="h-1.5 w-full rounded-full bg-ink/12" />
              <div className="h-1.5 w-[86%] rounded-full bg-ink/12" />
            </div>
            <div className="mt-3 rounded-[3px] bg-flame/[0.05] px-2 py-2 font-mono text-[12px] text-ink outline outline-[1.5px] outline-flame/70 sm:text-[13px]">
              <span className="hp-type">Ship it to 240 teams.</span>
            </div>
            <div className="mt-3 space-y-2">
              <div className="h-1.5 w-[94%] rounded-full bg-ink/12" />
              <div className="h-1.5 w-[70%] rounded-full bg-ink/12" />
            </div>
          </div>
        </div>
      </article>

      <article className={`${lightCard} lg:col-span-2`}>
        <h3 className={title}>Undo, snapshot, breathe.</h3>
        <p className={`${body} text-soft`}>
          Sixty steps of undo, plus snapshots you can restore. Every AI pass
          saves one for you.
        </p>
        <ol className="relative mt-7 space-y-5 pl-6">
          <span
            aria-hidden="true"
            className="absolute bottom-2 left-[5px] top-2 w-px bg-ink/15"
          />
          {HISTORY.map(([name, note], index) => (
            <li key={name} className="relative">
              <span
                aria-hidden="true"
                className={`absolute -left-6 top-1.5 h-[11px] w-[11px] rounded-full border-2 ${index === 1 ? "border-flame bg-flame" : "border-ink/30 bg-paper-3"}`}
              />
              <p className="text-[13.5px] font-semibold text-ink">{name}</p>
              <p className="text-xs text-soft">{note}</p>
            </li>
          ))}
        </ol>
      </article>

      <article className={`${lightCard} group lg:col-span-2`}>
        <h3 className={title}>Clean exits.</h3>
        <p className={`${body} text-soft`}>
          Keep the layout as a PDF, send a picture back as a JPEG or PNG, or take
          a clean reflow as Word, Markdown, or plain text.
        </p>
        <ul className="isolate mt-auto flex justify-center pt-9">
          {FORMATS.map(([format, hint, icon, tilt], index) => (
            <li
              key={format}
              // Each card lies over the next one, so no hint is covered.
              style={{ zIndex: FORMATS.length - index }}
              className={`relative -mx-[5px] flex h-28 w-[76px] flex-col items-center justify-between rounded-xl border border-ink/10 bg-paper p-2 text-ink shadow-md transition-[margin,transform] duration-300 group-hover:mx-0.5 group-hover:rotate-0 max-[340px]:mx-px max-[340px]:w-[55px] max-[340px]:px-1 ${tilt}`}
            >
              <Icon name={icon} size={40} />
              <span className="font-mono text-[12px] font-semibold">{format}</span>
              <span className="text-center text-[10px] leading-3 opacity-70">{hint}</span>
            </li>
          ))}
        </ul>
      </article>

      <article className={`${lightCard} lg:col-span-2`}>
        <h3 className={title}>Pages are yours to move.</h3>
        <p className={`${body} text-soft`}>
          Add a blank page, duplicate one, reorder them, or drop what you don’t
          need.
        </p>
        <div aria-hidden="true" className="mt-7 flex justify-center gap-3">
          {[1, 2, 3].map((page) => (
            <div
              key={page}
              className={`h-24 w-[68px] rounded-[4px] border bg-[#fffdf8] p-2 shadow-sm ${page === 2 ? "-translate-y-2 border-flame shadow-lg" : "border-ink/10"}`}
            >
              <div className="h-1 w-7 rounded-full bg-ink/40" />
              <div className="mt-2 space-y-1">
                <div className="h-0.5 w-full rounded-full bg-ink/15" />
                <div className="h-0.5 w-4/5 rounded-full bg-ink/15" />
                <div className="h-0.5 w-full rounded-full bg-ink/15" />
              </div>
              <p className="mt-6 text-center font-mono text-[9px] text-soft">{page}</p>
            </div>
          ))}
        </div>
        <ul className="mt-auto flex justify-center gap-1.5 pt-5">
          {PAGE_TOOLS.map(([icon, name]) => (
            <li
              key={name}
              className="flex items-center gap-1 rounded-full border border-ink/10 bg-paper px-2 py-1 text-[10.5px] text-soft"
            >
              <Icon name={icon} size={14} />
              {name}
            </li>
          ))}
        </ul>
      </article>

      <article
        className={`${card} dark-card-shadow border-ink bg-ink text-paper [--spot:rgb(241_216_121/0.16)] lg:col-span-2`}
      >
        <h3 className={title}>Bring a model, or don’t.</h3>
        <p className={`${body} text-paper/65`}>
          Tone, tightening, plain language, bullets and find-and-replace work
          with no key. Add one on the server for freeform rewrites and
          translation.
        </p>
        <ul className="mt-auto flex flex-wrap gap-1.5 pt-7">
          <li className="rounded-full bg-butter px-3 py-1.5 text-xs font-semibold text-ink">
            Built-in engine
          </li>
          {["OpenAI", "Anthropic", "Gemini", "Groq", "OpenRouter"].map((provider) => (
            <li
              key={provider}
              className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-paper/75"
            >
              {provider}
            </li>
          ))}
        </ul>
        <p className="mt-4 border-t border-white/10 pt-4 text-xs leading-5 text-paper/50">
          Only the text in scope is sent to a connected model. Never the raw PDF.
        </p>
      </article>
    </Spotlight>
  );
}
