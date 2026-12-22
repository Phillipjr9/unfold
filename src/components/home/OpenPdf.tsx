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
import { AlertTriangle, FileUp, X } from "lucide-react";
import { ACCEPTED_FILES, sourceTypeOf } from "@/lib/files";
import { cn, formatBytes } from "@/lib/format";
import { setPendingPdf } from "@/lib/pending-file";
import { MAX_FILE_BYTES } from "@/lib/types";

const OpenPdfContext = createContext<{ browse: () => void } | null>(null);

function carriesFiles(event: DragEvent): boolean {
  return Boolean(event.dataTransfer?.types.includes("Files"));
}

/**
 * Lets visitors drop a file anywhere on the page, or pick one from a button,
 * and opens it straight in the workspace.
 */
export function OpenPdfProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openFile = useCallback(
    (file: File) => {
      if (!sourceTypeOf(file)) {
        setError("The editor opens PDF, JPEG, and PNG files. For other types, use the tools page.");
        return;
      }
      if (file.size === 0) {
        setError("That file is empty.");
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        setError(
          `That file is ${formatBytes(file.size)}. The editor handles files up to 12 MB.`,
        );
        return;
      }
      setError(null);
      setPendingPdf(file);
      setOpening(file.name);
      router.push("/workspace");
    },
    [router],
  );

  const browse = useCallback(() => {
    router.prefetch("/workspace");
    inputRef.current?.click();
  }, [router]);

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
      if (file) openFile(file);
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

  return (
    <OpenPdfContext.Provider value={{ browse }}>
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
          if (file) openFile(file);
        }}
      />

      {dragging || opening ? (
        <div
          className={cn(
            "fixed inset-0 z-[95] flex items-center justify-center bg-ink/85 p-5 backdrop-blur-sm",
            dragging && "pointer-events-none",
          )}
        >
          <div className="flex h-full max-h-[520px] w-full max-w-3xl flex-col items-center justify-center rounded-[32px] border-2 border-dashed border-butter/70 px-6 text-center text-paper">
            {opening ? (
              <span className="spinner spinner-lg text-butter" aria-hidden="true" />
            ) : (
              <FileUp className="h-10 w-10 text-butter" aria-hidden="true" />
            )}
            <p className="hp-display mt-6 text-5xl" role="status">
              {opening ? "Opening your file…" : "Drop it here."}
            </p>
            <p className="mt-3 max-w-md text-sm leading-6 text-paper/70">
              {opening ??
                "PDFs, JPEGs, and PNGs up to 12 MB open straight in the editor."}
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="fixed bottom-5 left-1/2 z-[96] flex w-[min(92vw,440px)] -translate-x-1/2 items-start gap-3 rounded-2xl bg-ink px-4 py-3 text-sm leading-6 text-paper shadow-2xl"
        >
          <AlertTriangle className="mt-1 h-4 w-4 flex-none text-flame-2" aria-hidden="true" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss"
            className="mt-0.5 rounded-full p-1 text-paper/60 hover:text-paper"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </OpenPdfContext.Provider>
  );
}

export function ChoosePdfButton({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const context = useContext(OpenPdfContext);
  return (
    <button type="button" onClick={context?.browse} className={cn("cursor-pointer", className)}>
      {children}
    </button>
  );
}
