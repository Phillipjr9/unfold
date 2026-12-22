"use client";

import {
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ArrowUp, PenLine, Redo2, RotateCcw, Undo2 } from "lucide-react";
import { AiAvatar } from "@/components/AiAvatar";
import { localAsk } from "@/lib/ai/local";
import { QUICK_ACTIONS } from "@/lib/ai/quick-actions";
import { cn, getFontStack } from "@/lib/format";
import type { BlockStyle } from "@/lib/types";
import { diffWords } from "./wordDiff";

type DemoStyle = Partial<
  Pick<BlockStyle, "fontFamily" | "fontName" | "fontSize" | "bold" | "italic">
>;

type Version = { id: number; label: string; text: string; style: DemoStyle };

const ORIGINAL: Version = {
  id: 0,
  label: "Original",
  text: "We think the new onboarding is able to ship on Friday. It is important to note that there are a few pretty small rough edges, but they don't block the launch. Due to the fact that real feedback beats private polish, we would like to release it to approximately 240 teams so they recieve it prior to October.",
  style: {},
};

const ACTIONS = [
  ...QUICK_ACTIONS,
  { label: "Move to Monday", instruction: "Replace “Friday” with “Monday”" },
  { label: "Set in Georgia", instruction: "Use Georgia font" },
];

const GREETING =
  "Pick an edit, or type your own. I only change the selected paragraph.";

const MAX_VERSIONS = 12;

/** Underline the planted typo so it reads as part of the demo. */
function withSpellcheck(value: string): ReactNode {
  return value.split(/(recieve)/).map((piece, index) =>
    piece === "recieve" ? (
      <span
        key={index}
        className="underline decoration-flame/80 decoration-wavy decoration-1 underline-offset-4"
      >
        {piece}
      </span>
    ) : (
      piece
    ),
  );
}

export function LiveDemo() {
  const [versions, setVersions] = useState<Version[]>([ORIGINAL]);
  const [index, setIndex] = useState(0);
  const [reply, setReply] = useState(GREETING);
  const [prompt, setPrompt] = useState("");
  const [showChanges, setShowChanges] = useState(true);
  const [draft, setDraft] = useState<string | null>(null);
  const nextId = useRef(1);
  const discardDraft = useRef(false);
  const selectionRef = useRef<HTMLDivElement>(null);

  // On narrow screens the buttons sit below the page, so follow the edit.
  const revealParagraph = () => {
    requestAnimationFrame(() =>
      selectionRef.current?.scrollIntoView({ block: "nearest" }),
    );
  };

  const current = versions[index];
  const previous = index > 0 ? versions[index - 1] : null;
  const untouched = versions.length === 1;

  const commit = (version: Omit<Version, "id">) => {
    const id = nextId.current;
    nextId.current += 1;
    let next = [...versions.slice(0, index + 1), { ...version, id }];
    // Always keep the original at the start of the history.
    if (next.length > MAX_VERSIONS) {
      next = [next[0], ...next.slice(next.length - MAX_VERSIONS + 1)];
    }
    setVersions(next);
    setIndex(next.length - 1);
  };

  const run = (instruction: string, label: string) => {
    const result = localAsk(
      instruction,
      [{ id: "demo", text: current.text, fontSize: current.style.fontSize ?? 11 }],
      "selection",
    );
    const edit = result.edits[0];
    const text = edit?.text ?? current.text;
    const style: DemoStyle = { ...current.style, ...(edit?.style as DemoStyle) };
    const changed =
      text !== current.text ||
      JSON.stringify(style) !== JSON.stringify(current.style);

    if (changed) {
      commit({ label, text, style });
      setReply(result.message);
      revealParagraph();
    } else {
      setReply(
        edit ? "The paragraph already looks like that." : result.message,
      );
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const instruction = prompt.trim();
    if (!instruction) return;
    run(
      instruction,
      instruction.length > 26 ? `${instruction.slice(0, 25)}…` : instruction,
    );
    setPrompt("");
  };

  const startTyping = () => {
    discardDraft.current = false;
    setDraft(current.text);
  };

  const finishTyping = () => {
    if (draft === null) return;
    setDraft(null);
    if (discardDraft.current || draft === current.text) return;
    commit({ label: "Typed edit", text: draft, style: current.style });
    setReply("Typed straight onto the page, just like in the editor.");
  };

  const onDraftKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      discardDraft.current = true;
      event.currentTarget.blur();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.currentTarget.blur();
    }
  };

  const reset = () => {
    setVersions([ORIGINAL]);
    setIndex(0);
    setReply(GREETING);
    setDraft(null);
  };

  const paragraphStyle = {
    fontFamily: current.style.fontFamily
      ? getFontStack(current.style.fontFamily, current.style.fontName)
      : undefined,
    fontWeight: current.style.bold ? 700 : undefined,
    fontStyle: current.style.italic ? "italic" : undefined,
    fontSize: current.style.fontSize
      ? `${Math.min(24, Math.max(10, current.style.fontSize * 1.25))}px`
      : undefined,
  };

  const toolbarButton =
    "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs text-paper/75 transition-colors hover:bg-white/10 hover:text-paper disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent";

  return (
    <div className="rounded-[26px] border border-ink/20 bg-ink p-2 text-left text-paper shadow-[0_50px_90px_-40px_rgba(22,33,28,0.75)] sm:p-2.5">
      {/* Window bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-2 pt-0.5 sm:px-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="hidden gap-1.5 sm:flex" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-flame-2" />
            <span className="h-2.5 w-2.5 rounded-full bg-butter" />
            <span className="h-2.5 w-2.5 rounded-full bg-sage" />
          </span>
          <span className="truncate font-mono text-[11px] text-paper/60">
            northwind-q3-brief.pdf
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            className={toolbarButton}
            onClick={() => setIndex(index - 1)}
            disabled={index === 0}
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            Undo
          </button>
          <button
            type="button"
            className={toolbarButton}
            onClick={() => setIndex(index + 1)}
            disabled={index >= versions.length - 1}
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Redo</span>
          </button>
          <button
            type="button"
            className={toolbarButton}
            onClick={reset}
            disabled={untouched}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Reset</span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={showChanges}
            onClick={() => setShowChanges((value) => !value)}
            className={cn(toolbarButton, "ml-1 gap-2")}
          >
            <span
              aria-hidden="true"
              className={cn(
                "relative h-4 w-7 rounded-full transition-colors",
                showChanges ? "bg-butter" : "bg-white/20",
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 h-3 w-3 rounded-full bg-ink transition-[left]",
                  showChanges ? "left-3.5" : "left-0.5",
                )}
              />
            </span>
            Changes
          </button>
        </div>
      </div>

      <div className="grid gap-2 lg:grid-cols-[272px_minmax(0,1fr)_168px]">
        {/* Page */}
        <div className="dot-grid flex items-start justify-center rounded-[18px] bg-paper-2 px-3 py-5 text-ink sm:px-8 sm:py-8 lg:order-2">
          <div
            className="document-shadow w-full max-w-[520px] rounded-[3px] bg-[#fffdf8] px-5 py-6 sm:px-10 sm:py-9"
            style={{ fontFamily: '"Times New Roman", Times, serif' }}
          >
            <div className="flex justify-between gap-3 font-sans text-[8.5px] font-semibold uppercase tracking-[0.16em] text-soft">
              <span>Northwind Studio / Internal note</span>
              <span>1 / 2</span>
            </div>
            <p className="mt-5 text-[26px] font-bold leading-[1.08] sm:text-[31px]">
              A calmer way to ship
              <span className="block text-flame">the Atlas update</span>
            </p>
            <p className="mt-3 font-sans text-[11px] leading-[1.6] text-ink/60">
              A short brief on what changes, what stays the same, and what we
              need from each other before launch.
            </p>
            <p className="mt-6 text-[15px] font-bold">Where we are</p>

            <div
              ref={selectionRef}
              className="relative mt-3 scroll-mb-6 scroll-mt-28 rounded-[3px] bg-flame/[0.045] px-2.5 py-2 outline outline-[1.5px] outline-flame/80"
            >
              {[
                "-left-1 -top-1",
                "-right-1 -top-1",
                "-bottom-1 -left-1",
                "-bottom-1 -right-1",
              ].map((corner) => (
                <span
                  key={corner}
                  aria-hidden="true"
                  className={cn("absolute h-2 w-2 border border-flame bg-[#fffdf8]", corner)}
                />
              ))}
              <button
                type="button"
                onClick={startTyping}
                disabled={draft !== null}
                className="absolute -top-3 right-3 inline-flex cursor-pointer items-center gap-1 rounded-full bg-flame px-2.5 py-1 font-sans text-[9px] font-semibold uppercase tracking-[0.12em] text-white transition-colors hover:bg-ink disabled:bg-ink"
              >
                <PenLine className="h-2.5 w-2.5" aria-hidden="true" />
                {draft === null ? "Click to type" : "Esc to cancel"}
              </button>

              {draft === null ? (
                <p
                  key={current.id}
                  onClick={startTyping}
                  className="cursor-text whitespace-pre-wrap break-words pt-1 text-[14px] leading-[1.6] sm:text-[15px]"
                  style={paragraphStyle}
                  data-testid="demo-paragraph"
                >
                  {!current.text.trim() ? (
                    <span className="italic text-soft">(paragraph cleared)</span>
                  ) : showChanges && previous ? (
                    diffWords(previous.text, current.text).map((part, i) => {
                      if (part.type === "same") {
                        return <span key={i}>{withSpellcheck(part.value)}</span>;
                      }
                      if (part.type === "removed") {
                        return (
                          <del
                            key={i}
                            className="text-flame/60 decoration-flame/70"
                          >
                            {part.value}
                          </del>
                        );
                      }
                      return (
                        <ins key={i} className="no-underline">
                          <span className="hp-added">
                            {withSpellcheck(part.value.trimEnd())}
                          </span>
                          {part.value.slice(part.value.trimEnd().length)}
                        </ins>
                      );
                    })
                  ) : (
                    withSpellcheck(current.text)
                  )}
                </p>
              ) : (
                <textarea
                  autoFocus
                  value={draft}
                  aria-label="Edit the paragraph"
                  onChange={(event) => setDraft(event.target.value)}
                  onBlur={finishTyping}
                  onKeyDown={onDraftKey}
                  ref={(node) => {
                    if (!node) return;
                    node.style.height = "auto";
                    node.style.height = `${node.scrollHeight}px`;
                  }}
                  className="block w-full resize-none overflow-hidden bg-transparent pt-1 text-[14px] leading-[1.6] outline-none sm:text-[15px]"
                  style={paragraphStyle}
                />
              )}
            </div>

            {/* Left out on stacked layouts to keep the buttons close. */}
            <div className="hidden lg:block">
              <p className="mt-6 text-[15px] font-bold">What changes now</p>
              <ul className="mt-2 space-y-1.5 text-[12.5px] leading-[1.55] text-ink/55">
                <li>
                  • New accounts will start with a guided three-step setup
                  instead of an empty dashboard.
                </li>
                <li>
                  • The weekly summary will arrive on Monday morning, using the
                  same plain layout as this note.
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Ask panel */}
        <div className="flex flex-col rounded-[18px] bg-white/[0.05] p-4 lg:order-1">
          <div className="flex items-center gap-2.5">
            <AiAvatar size={34} />
            <div>
              <p className="text-sm font-semibold">Ask Unfold</p>
              <p className="flex items-center gap-1.5 text-[11px] text-paper/55">
                <span className="h-1.5 w-1.5 rounded-full bg-[#7fd99a]" aria-hidden="true" />
                Built-in engine · paragraph selected
              </p>
            </div>
          </div>

          <p
            aria-live="polite"
            className="mt-4 min-h-[68px] rounded-2xl rounded-tl-md bg-white/[0.08] px-3.5 py-3 text-[12.5px] leading-[1.6] text-paper/85"
            data-testid="demo-reply"
          >
            {reply}
          </p>

          <div className="mt-3 grid grid-cols-2 gap-1.5">
            {ACTIONS.map((action) => (
              <button
                key={action.label}
                type="button"
                title={action.instruction}
                onClick={() => run(action.instruction, action.label)}
                className={cn(
                  "cursor-pointer rounded-xl border border-white/12 px-2.5 py-2 text-left text-xs font-medium text-paper/85 transition-colors hover:border-butter hover:bg-butter hover:text-ink",
                  untouched && action.label === "Shorten" && "hp-pulse border-butter/70",
                )}
              >
                {action.label}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="mt-3 flex items-center gap-2 rounded-2xl border border-white/15 bg-black/20 py-1.5 pl-3.5 pr-1.5 focus-within:border-butter/70">
            <input
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Or type: make it bold"
              aria-label="Tell Unfold how to change the paragraph"
              maxLength={200}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-paper outline-none placeholder:text-paper/40"
            />
            <button
              type="submit"
              aria-label="Apply instruction"
              disabled={!prompt.trim()}
              className="flex h-8 w-8 flex-none cursor-pointer items-center justify-center rounded-xl bg-butter text-ink disabled:cursor-default disabled:opacity-35"
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>

          <p className="mt-auto pt-3 text-[11px] leading-[1.6] text-paper/45">
            This runs in your browser. Nothing you type here is sent anywhere.
          </p>
        </div>

        {/* History */}
        <div className="min-w-0 rounded-[18px] bg-white/[0.05] p-3 lg:order-3">
          <p className="px-1 font-mono text-[9.5px] uppercase tracking-[0.2em] text-paper/45">
            History
          </p>
          <ol className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto lg:max-h-[440px] lg:flex-col lg:overflow-y-auto">
            {versions.map((version, i) => (
              <li key={version.id} className="flex-none">
                <button
                  type="button"
                  onClick={() => {
                    setIndex(i);
                    setReply(`Showing “${version.label}”.`);
                    revealParagraph();
                  }}
                  aria-current={i === index ? "step" : undefined}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-[11.5px] transition-colors lg:whitespace-normal",
                    i === index
                      ? "bg-paper text-ink"
                      : "text-paper/65 hover:bg-white/10",
                    i > index && "opacity-50",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-1.5 w-1.5 flex-none rounded-full",
                      i === index ? "bg-flame" : "bg-paper/30",
                    )}
                  />
                  {version.label}
                </button>
              </li>
            ))}
          </ol>
          {untouched ? (
            <p className="mt-2 hidden px-1 text-[11px] leading-[1.6] text-paper/40 lg:block">
              Every edit lands here. Click any step to go back.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
