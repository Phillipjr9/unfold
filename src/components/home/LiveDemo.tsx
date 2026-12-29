"use client";

import {
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AiAvatar } from "@/components/AiAvatar";
import { Icon } from "@/components/Icon";
import { localAsk } from "@/lib/ai/local";
import { QUICK_ACTIONS } from "@/lib/ai/quick-actions";
import { cn, getFontLabel, getFontStack } from "@/lib/format";
import type { BlockStyle } from "@/lib/types";
import { diffWords } from "./wordDiff";

type DemoStyle = Partial<
  Pick<BlockStyle, "fontFamily" | "fontName" | "fontSize" | "bold" | "italic">
>;

type Version = { id: number; label: string; text: string; style: DemoStyle };

const ORIGINAL: Version = {
  id: 0,
  label: "Original",
  text: "We think the new onboarding is able to ship on Friday. It's important to note that we've all been really looking forward to this one for quite a while now. Due to the fact that real feedback beats private polish, we would like to release it to approximately 240 teams so they recieve it prior to October.",
  style: {},
};

const ACTIONS = [
  ...QUICK_ACTIONS,
  { label: "Move to Monday", instruction: "Replace “Friday” with “Monday”" },
  { label: "Set in Georgia", instruction: "Use Georgia font" },
];

function ask(instruction: string, version: Version) {
  return localAsk(
    instruction,
    [{ id: "demo", text: version.text, fontSize: version.style.fontSize ?? 11 }],
    "selection",
  );
}

// The demo opens mid-edit, showing what "Shorten" does to the paragraph.
const FIRST_EDIT: Version = {
  id: 1,
  label: "Shorten",
  text:
    ask(ACTIONS.find((action) => action.label === "Shorten")!.instruction, ORIGINAL).edits[0]
      ?.text ?? ORIGINAL.text,
  style: {},
};

const MAX_VERSIONS = 12;

const countWords = (value: string) => value.match(/[^\s•]+/g)?.length ?? 0;

/** What the last edit did, in the order it happened. */
function stepsFor(before: Version, after: Version): Array<[string, string]> {
  const { fontName, fontFamily, fontSize = 11 } = after.style;
  const face = [
    fontName || (fontFamily ? getFontLabel(fontFamily) : "Times New Roman"),
    `${fontSize} pt`,
    after.style.bold ? "bold" : "",
    after.style.italic ? "italic" : "",
  ]
    .filter(Boolean)
    .join(", ");
  const restyled = JSON.stringify(before.style) !== JSON.stringify(after.style);
  const from = countWords(before.text);
  const to = countWords(after.text);
  const length =
    from === to
      ? "Same length"
      : `${from} words, ${to < from ? "down" : "up"} to ${to}`;

  return [
    after.label === "Typed edit"
      ? ["You typed it", "No AI involved"]
      : ["Read the paragraph", `${from} words`],
    [restyled ? "Changed the type" : "Kept the font", face],
    after.text === before.text
      ? ["Left the words alone", "Only the style changed"]
      : [after.text.startsWith("•") ? "Made a bullet list" : "Rewrote it in place", length],
  ];
}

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
  const [versions, setVersions] = useState<Version[]>([ORIGINAL, FIRST_EDIT]);
  const [index, setIndex] = useState(1);
  const [kept, setKept] = useState<ReadonlySet<number>>(new Set());
  // Quiet notes are for screen readers; the steps already show what happened.
  const [note, setNote] = useState({ text: "", quiet: true });
  const [prompt, setPrompt] = useState("");
  const [showChanges, setShowChanges] = useState(true);
  const [draft, setDraft] = useState<string | null>(null);
  const nextId = useRef(2);
  const discardDraft = useRef(false);
  const selectionRef = useRef<HTMLDivElement>(null);

  // On narrow screens the buttons sit below the page, so follow the edit.
  const revealParagraph = () => {
    requestAnimationFrame(() =>
      selectionRef.current?.scrollIntoView({ block: "nearest" }),
    );
  };

  const untouched = versions.length === 1;
  const current = versions[index];
  const previous = index > 0 ? versions[index - 1] : null;
  const pending = previous !== null && !kept.has(current.id);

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
    const result = ask(instruction, current);
    const edit = result.edits[0];
    const text = edit?.text ?? current.text;
    const style: DemoStyle = { ...current.style, ...(edit?.style as DemoStyle) };
    const changed =
      text !== current.text ||
      JSON.stringify(style) !== JSON.stringify(current.style);

    if (changed) {
      commit({ label, text, style });
      setNote({ text: result.message, quiet: true });
      revealParagraph();
    } else {
      setNote({
        text:
          edit || result.message.startsWith("No changes")
            ? "The paragraph already looks like that."
            : "This demo runs a small built-in engine that can’t do that one. Try a button below, or open your own file.",
        quiet: false,
      });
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
    setNote({ text: "Typed straight onto the page.", quiet: true });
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
    setNote({ text: "", quiet: true });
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
    <div className="rounded-[26px] border border-white/12 bg-white/[0.04] p-2 text-left text-paper shadow-[0_60px_120px_-50px_rgba(0,0,0,0.9)] sm:p-2.5">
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
            <Icon name="undo.webp" size={16} />
            Undo
          </button>
          <button
            type="button"
            className={toolbarButton}
            onClick={() => setIndex(index + 1)}
            disabled={index >= versions.length - 1}
          >
            <Icon name="redo.webp" size={16} />
            <span className="sr-only sm:not-sr-only">Redo</span>
          </button>
          <button
            type="button"
            className={toolbarButton}
            onClick={reset}
            disabled={untouched}
          >
            <Icon name="reset.webp" size={16} />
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

      <div className="grid gap-2 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* Page */}
        <div className="flex min-w-0 items-start justify-center rounded-[18px] bg-night-3 px-3 py-5 text-ink sm:px-8 sm:py-8">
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
                <Icon name="sign.webp" size={14} />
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
                  ) : showChanges && pending ? (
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

        {/* DocUnfold AI */}
        <div className="flex min-w-0 flex-col gap-3 rounded-[18px] bg-white/[0.05] p-4">
          <div className="flex items-center gap-2.5">
            <AiAvatar size={36} />
            <div>
              <p className="text-sm font-semibold">DocUnfold AI</p>
              <p className="flex items-center gap-1.5 text-[11.5px] text-paper/55">
                <span className="h-1.5 w-1.5 rounded-full bg-[#7fd99a]" aria-hidden="true" />
                Working on the selected paragraph
              </p>
            </div>
          </div>

          {previous ? (
            <>
              <ol className="space-y-1.5">
                {stepsFor(previous, current).map(([title, detail], step) => (
                  <li
                    key={`${current.id}-${step}`}
                    style={{ "--delay": `${0.1 + step * 0.22}s` } as CSSProperties}
                    className="hp-step flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
                  >
                    <Icon name="check.webp" size={17} className="mt-0.5" />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium">{title}</span>
                      <span className="block truncate text-[11.5px] text-paper/55">{detail}</span>
                    </span>
                  </li>
                ))}
              </ol>
              {pending ? (
                <div className="grid grid-cols-2 gap-2 text-[12.5px] font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setKept(new Set(kept).add(current.id));
                      setNote({ text: "Change kept.", quiet: true });
                    }}
                    className="cursor-pointer rounded-xl bg-butter py-2 text-ink transition-[filter] hover:brightness-110"
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      // Rejecting drops the proposal from the history
                      // altogether — the paragraph goes back to how it was.
                      setVersions(versions.slice(0, index));
                      setIndex(index - 1);
                      setNote({
                        text: "Proposal rejected — nothing changed.",
                        quiet: true,
                      });
                    }}
                    className="cursor-pointer rounded-xl border border-white/15 py-2 text-paper/85 transition-colors hover:border-white/40"
                  >
                    Reject
                  </button>
                </div>
              ) : (
                <p className="rounded-xl bg-white/[0.05] py-2 text-center text-[12.5px] text-paper/65">
                  Kept. Ask for something else.
                </p>
              )}
            </>
          ) : (
            <p className="rounded-xl border border-dashed border-white/15 px-3 py-3 text-[12.5px] leading-[1.6] text-paper/70">
              Pick an edit or type your own. I only change the selected paragraph.
            </p>
          )}

          <p
            aria-live="polite"
            data-testid="demo-reply"
            className={cn(
              "rounded-xl bg-white/[0.08] px-3 py-2.5 text-[12.5px] leading-[1.6] text-paper/85",
              (note.quiet || !note.text) && "sr-only",
            )}
          >
            {note.text}
          </p>

          <div className="flex flex-wrap gap-1.5">
            {ACTIONS.map((action) => (
              <button
                key={action.label}
                type="button"
                title={action.instruction}
                onClick={() => run(action.instruction, action.label)}
                className="cursor-pointer rounded-full border border-white/12 px-3 py-1.5 text-xs font-medium text-paper/80 transition-colors hover:border-butter hover:bg-butter hover:text-ink"
              >
                {action.label}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="flex items-center gap-2 rounded-2xl border border-white/15 bg-black/20 py-1.5 pl-3.5 pr-1.5 focus-within:border-butter/70">
            <input
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Or type: make it bold"
              aria-label="Tell DocUnfold how to change the paragraph"
              maxLength={200}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-paper outline-none placeholder:text-paper/45"
            />
            <button
              type="submit"
              aria-label="Apply instruction"
              disabled={!prompt.trim()}
              className="flex h-8 w-8 flex-none cursor-pointer items-center justify-center rounded-xl bg-butter text-ink disabled:cursor-default disabled:opacity-35"
            >
              <Icon name="up.webp" size={20} />
            </button>
          </form>

          <p className="mt-auto text-[11px] leading-[1.6] text-paper/45">
            This demo runs in your browser. Nothing you type here is sent anywhere.
          </p>
        </div>
      </div>

      {/* History */}
      <div className="mt-2 flex items-center gap-2 rounded-[14px] bg-white/[0.05] px-3 py-1.5">
        <p className="flex-none font-mono text-[9.5px] uppercase tracking-[0.2em] text-paper/45">
          History
        </p>
        <ol className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto p-0.5">
          {versions.map((version, i) => (
            <li key={version.id} className="flex-none">
              <button
                type="button"
                onClick={() => {
                  setIndex(i);
                  setNote({ text: `Showing “${version.label}”.`, quiet: true });
                  revealParagraph();
                }}
                aria-current={i === index ? "step" : undefined}
                className={cn(
                  "flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11.5px] transition-colors",
                  i === index ? "bg-paper text-ink" : "text-paper/65 hover:bg-white/10",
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
      </div>
    </div>
  );
}
