"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Icon } from "@/components/Icon";
import { cn, formatBytes } from "@/lib/format";
import type { AiStatus } from "@/lib/types";
import { useOpenFile } from "./OpenPdf";

const CHIPS = ["Make it shorter", "More formal", "Plain language", "Bullet points", "Fix mistakes"];

/** Typed in the empty box. The built-in engine can do each of these. */
const BUILT_IN_IDEAS = [
  "Make it shorter",
  "Fix spelling and grammar",
  "Keep every number, just fix grammar",
  "Turn this into a numbered list",
  "Replace “Friday” with “Monday”",
  "Shift every date by 30 days",
];

/** Shown instead once a model is connected, which takes free-form requests. */
const MODEL_IDEAS = [
  "Make the opening paragraph shorter",
  "Translate this into French",
  "Rewrite the summary for a client, keeping every number",
  "Fix spelling and grammar",
  "Change every Friday to Monday",
];

/** Types and erases the ideas in turn, unless paused or motion is unwelcome. */
function useTypedIdea(ideas: string[], paused: boolean): string {
  const [typed, setTyped] = useState(ideas[0]);

  useEffect(() => {
    if (paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let index = 0;
    let length = ideas[0].length;
    let erasing = false;
    let timer = 0;
    const step = () => {
      let wait = erasing ? 24 : 48;
      if (!erasing && length === ideas[index].length) {
        erasing = true;
        wait = 1900;
      } else if (erasing && length === 0) {
        erasing = false;
        index = (index + 1) % ideas.length;
        wait = 260;
      } else {
        length += erasing ? -1 : 1;
      }
      setTyped(ideas[index].slice(0, length));
      timer = window.setTimeout(step, wait);
    };
    timer = window.setTimeout(step, 1600);
    return () => window.clearTimeout(timer);
  }, [ideas, paused]);

  return typed;
}

/** The front door: say what to change, add a file, and the editor does it. */
export function CommandBar() {
  const { instruction, setInstruction, attached, detach, browse, send, openSample } =
    useOpenFile();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const idea = useTypedIdea(
    status?.generative ? MODEL_IDEAS : BUILT_IN_IDEAS,
    focused || instruction !== "",
  );

  useEffect(() => {
    let live = true;
    fetch("/api/ai/status")
      .then((response) => (response.ok ? (response.json() as Promise<AiStatus>) : null))
      .then((value) => {
        if (live) setStatus(value);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl">
      <form
        onSubmit={submit}
        className="rounded-[26px] bg-gradient-to-b from-white/25 via-white/10 to-flame-2/45 p-px shadow-[0_30px_80px_-30px_rgba(230,122,75,0.55)] transition-colors focus-within:from-butter/70 focus-within:to-flame-2/80"
      >
        <div className="rounded-[25px] bg-night-2 p-3 text-left">
          <div className="flex items-start gap-2.5 px-2 pt-2">
            <Icon name="sparkles.webp" size={20} className="mt-0.5" />
            <textarea
              ref={inputRef}
              rows={2}
              maxLength={600}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              onKeyDown={onKeyDown}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder={focused ? "Say what should change…" : idea}
              aria-label="What should change in your document?"
              enterKeyHint="go"
              className="min-h-12 w-full resize-none bg-transparent text-[16px] leading-6 text-paper outline-none placeholder:text-paper/50"
            />
          </div>

          {attached ? (
            <p className="mx-2 mb-1 mt-1 flex w-fit max-w-full items-center gap-2 rounded-lg bg-white/10 py-1 pl-2.5 pr-1 text-[12.5px] text-paper">
              <Icon name="check.webp" size={14} />
              <span className="truncate">{attached.name}</span>
              <span className="flex-none text-paper/55">{formatBytes(attached.size)}</span>
              <button
                type="button"
                onClick={detach}
                aria-label={`Remove ${attached.name}`}
                className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded-md hover:bg-white/10"
              >
                <Icon name="close.webp" size={12} />
              </button>
            </p>
          ) : null}

          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => browse("attach")}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-white/12 bg-white/[0.05] px-3 text-[13px] text-paper/80 transition-colors hover:border-white/30 hover:text-paper"
            >
              <Icon name="folder.webp" size={18} />
              {attached ? "Change file" : "Add a PDF or photo"}
            </button>
            <div className="flex items-center gap-3">
              {status ? (
                <span
                  title={status.hint}
                  className="hidden items-center gap-1.5 text-[11.5px] text-paper/55 sm:flex"
                >
                  <span
                    aria-hidden="true"
                    className={cn("h-1.5 w-1.5 rounded-full", status.generative ? "bg-[#7fd99a]" : "bg-butter")}
                  />
                  {status.generative ? "AI model connected" : "Built-in engine"}
                </span>
              ) : null}
              <button
                type="submit"
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-butter pl-4 pr-3 text-[13.5px] font-semibold text-ink transition-[filter] hover:brightness-110"
              >
                {attached && !instruction.trim() ? "Open" : "Edit"}
                <Icon name="arrow-right.webp" size={18} />
              </button>
            </div>
          </div>
        </div>
      </form>

      <ul aria-label="Ideas to try" className="mt-4 flex flex-wrap justify-center gap-2">
        {CHIPS.map((chip) => (
          <li key={chip}>
            <button
              type="button"
              aria-pressed={instruction === chip}
              onClick={() => {
                setInstruction(chip);
                inputRef.current?.focus({ preventScroll: true });
              }}
              className="cursor-pointer rounded-full border border-white/12 bg-white/[0.04] px-3.5 py-1.5 text-[12.5px] text-paper/70 transition-colors hover:border-butter/60 hover:text-paper aria-pressed:border-butter aria-pressed:bg-butter/15 aria-pressed:text-paper"
            >
              {chip}
            </button>
          </li>
        ))}
      </ul>

      <p className="mt-4 text-[13px] leading-6 text-paper/55">
        No file handy?{" "}
        <button
          type="button"
          onClick={openSample}
          className="cursor-pointer font-medium text-butter underline decoration-butter/40 underline-offset-4 hover:decoration-butter"
        >
          Try it on the sample brief
        </button>
        <span className="block text-[12px] text-paper/45">
          PDF, JPEG, or PNG up to 12 MB
          <span className="hidden sm:inline">, or drop one anywhere on this page</span>.
        </span>
      </p>
    </div>
  );
}
