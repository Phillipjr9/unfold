"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Icon } from "@/components/Icon";
import { ACCEPTED_FILES, sourceTypeOf } from "@/lib/files";
import { cn, formatBytes } from "@/lib/format";
import { setHandoff, type Handoff } from "@/lib/pending-file";
import { MAX_FILE_BYTES } from "@/lib/types";

/** What to do with the next file the picker returns. */
type PickIntent = "open" | "attach" | "send";

type OpenFile = {
  /** The edit typed into the command bar. It travels to the editor with a file. */
  instruction: string;
  setInstruction: (value: string) => void;
  /** A file added in the command bar, waiting to be sent. */
  attached: File | null;
  detach: () => void;
  browse: (intent?: PickIntent) => void;
  /** Sends the command bar: the added file if there is one, or asks for one. */
  send: () => void;
  /** Opens the sample brief and runs the typed edit on it. */
  openSample: () => void;
};

const OpenFileContext = createContext<OpenFile | null>(null);

export function useOpenFile(): OpenFile {
  const context = useContext(OpenFileContext);
  if (!context) throw new Error("useOpenFile needs an OpenPdfProvider above it.");
  return context;
}

function carriesFiles(event: DragEvent): boolean {
  return Boolean(event.dataTransfer?.types.includes("Files"));
}

/** Why the editor can't open this file, or null if it can. */
function problemWith(file: File): string | null {
  if (!sourceTypeOf(file)) {
    return "The editor opens PDF, JPEG, and PNG files. For other types, use the tools page.";
  }
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_FILE_BYTES) {
    return `That file is ${formatBytes(file.size)}. The editor handles files up to 12 MB.`;
  }
  return null;
}

/**
 * Lets visitors drop a file anywhere on the page, or pick one from a button,
 * and opens it straight in the workspace.
 */
export function OpenPdfProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const intentRef = useRef<PickIntent>("open");
  // The window's drop handler reads this, so it needn't resubscribe per keystroke.
  const instructionRef = useRef("");
  const [instruction, setInstructionState] = useState("");
  const [attached, setAttached] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [opening, setOpening] = useState<{ name: string; then?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const setInstruction = useCallback((value: string) => {
    instructionRef.current = value;
    setInstructionState(value);
  }, []);

  const go = useCallback(
    (handoff: Handoff, name: string) => {
      setHandoff(handoff);
      setError(null);
      setOpening({ name, then: handoff.instruction });
      router.push("/workspace");
    },
    [router],
  );

  const openFile = useCallback(
    (file: File, edit = "") => {
      const problem = problemWith(file);
      if (problem) setError(problem);
      else go({ file, instruction: edit.trim() || undefined }, file.name);
    },
    [go],
  );

  const browse = useCallback(
    (intent: PickIntent = "open") => {
      intentRef.current = intent;
      router.prefetch("/workspace");
      inputRef.current?.click();
    },
    [router],
  );

  const pick = (file: File) => {
    const intent = intentRef.current;
    if (intent !== "attach") {
      openFile(file, intent === "send" ? instructionRef.current : "");
      return;
    }
    const problem = problemWith(file);
    setError(problem);
    if (!problem) setAttached(file);
  };

  const context: OpenFile = {
    instruction,
    setInstruction,
    attached,
    detach: () => setAttached(null),
    browse,
    send: () => {
      if (attached) openFile(attached, instruction);
      else browse("send");
    },
    openSample: () =>
      go({ sample: true, instruction: instruction.trim() || undefined }, "The sample brief"),
  };

  useEffect(() => {
    // dragenter/dragleave fire for every child element, so count the depth.
    let depth = 0;

    const onEnter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setDragging(true);
      router.prefetch("/workspace");
    };
    const onOver = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
    };
    const onLeave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const file = event.dataTransfer?.files?.[0];
      if (file) openFile(file, instructionRef.current);
    };

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [openFile, router]);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(null), 6000);
    return () => window.clearTimeout(timer);
  }, [error]);

  const edit = opening ? opening.then : instruction.trim();

  return (
    <OpenFileContext.Provider value={context}>
      {children}

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_FILES}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="home-pdf-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) pick(file);
        }}
      />

      {dragging || opening ? (
        <div
          className={cn(
            "fixed inset-0 z-[95] flex items-center justify-center bg-night/85 p-5 backdrop-blur-sm",
            dragging && "pointer-events-none",
          )}
        >
          <div className="flex h-full max-h-[520px] w-full max-w-3xl flex-col items-center justify-center rounded-[32px] border-2 border-dashed border-butter/70 px-6 text-center text-paper">
            {opening ? (
              <span className="spinner spinner-lg text-butter" aria-hidden="true" />
            ) : (
              <Icon name="folder.webp" size={72} />
            )}
            <p className="hp-display mt-6 text-5xl" role="status">
              {opening ? "Opening your file…" : "Drop it here."}
            </p>
            <p className="mt-3 max-w-md text-sm leading-6 text-paper/70">
              {opening?.name ?? "PDFs, JPEGs, and PNGs up to 12 MB open straight in the editor."}
            </p>
            {edit ? (
              <p className="mt-4 flex max-w-md items-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-sm">
                <Icon name="sparkles.webp" size={18} />
                <span className="line-clamp-2 text-left">Then: {edit}</span>
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="fixed bottom-5 left-1/2 z-[96] flex w-[min(92vw,440px)] -translate-x-1/2 items-start gap-3 rounded-2xl border border-white/12 bg-night-3 px-4 py-3 text-sm leading-6 text-paper shadow-2xl"
        >
          <Icon name="warning.webp" size={20} className="mt-0.5" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss"
            className="mt-0.5 rounded-full p-1 text-paper/60 hover:text-paper"
          >
            <Icon name="close.webp" size={16} />
          </button>
        </div>
      ) : null}
    </OpenFileContext.Provider>
  );
}

export function ChoosePdfButton({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const { browse } = useOpenFile();
  return (
    <button type="button" onClick={() => browse()} className={cn("cursor-pointer", className)}>
      {children}
    </button>
  );
}
