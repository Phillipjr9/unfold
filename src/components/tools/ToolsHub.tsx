"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Brand } from "@/components/Brand";
import { Icon } from "@/components/Icon";
import { ShareDialog } from "@/components/ShareDialog";
import { fileIcon, sourceTypeOf, type NamedFile } from "@/lib/files";
import { cn, fileStem, formatBytes, plural } from "@/lib/format";
import { setHandoff } from "@/lib/pending-file";
import { exportDocument } from "@/lib/pdf/export";
import { createOcrWorker } from "@/lib/image/ocr";
import { analyzePdf, forEachPdfPage, renderPdfPages } from "@/lib/pdf/import";
import {
  addImageToPdf,
  addPageNumbers,
  addWatermark,
  annotatePdf,
  bytesFile,
  coverWatermark,
  extractPages,
  fillForm,
  insertTablePdf,
  mergePdfs,
  parsePageNumbers,
  parsePageOrder,
  readFileBuffer,
  removePages,
  reorderPages,
  resizePdf,
  rotatePdf,
  signPdf,
  splitPdf,
  textFile,
  writableText,
} from "@/lib/tools/helpers";
import { localAsk } from "@/lib/ai/local";
import { QUICK_ACTIONS } from "@/lib/ai/quick-actions";
import { isToolId, PICTURE_TOOLS, TOOLS, type ToolId } from "@/lib/tools/catalog";
import { editPicture } from "@/lib/tools/picture";
import { FormCreator, FormFillPanel, listFormFieldsDetailed, type FormFieldDetail } from "./FormTools";
import { BulkFillPanel, ExtractPanel, TemplatesPanel } from "./BulkTools";
import { MarkupPanel, ProtectPanel, RedactPanel } from "./MarkupTools";
import { MAX_FILE_BYTES } from "@/lib/types";

/** What each tool's file picker takes, where that isn't just a PDF. */
const TAKES: Partial<Record<ToolId, [accept: string, label: string]>> = {
  editimage: [".jpg,.jpeg,.png", "JPG or PNG"],
  share: [".pdf,.jpg,.jpeg,.png", "PDF, JPG, or PNG"],
  jpg2pdf: [".jpg,.jpeg", "JPG"],
  png2pdf: [".png", "PNG"],
  word2pdf: [".docx", "DOCX"],
  ppt2pdf: [".pptx", "PPTX"],
  excel2pdf: [".xlsx,.xls", "XLSX or XLS"],
};

const LOST_CHARACTERS = "Characters this tool can’t write, such as Chinese or Ł, appear as “?”.";

function getErrorMessage(error: unknown): string {
  const message = error instanceof Error && error.message ? error.message : "";
  // Parser and image-decoder complaints name offsets and byte signatures,
  // which tell the person nothing; the file was the wrong kind, or damaged.
  if (
    /Failed to parse PDF|No PDF header|Invalid PDF|Failed to read|SOI not found|not a PNG|Invalid image|unidentified image/i.test(
      message,
    )
  )
    return "That file doesn’t look like what this tool takes, or it may be damaged.";
  return message || "Something went wrong. Please try again.";
}

/** Whether a picked file is of a kind an `accept` list names, by ending or type. */
function matchesAccept(file: File, accept: string): boolean {
  return accept
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .some((token) => (token.startsWith(".") ? file.name.toLowerCase().endsWith(token) : file.type === token));
}

/** Past this, a tool run can exhaust the tab trying; say so instead of dying silently. */
const MAX_TOOL_BYTES = 25 * 1024 * 1024;

function ToolButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-2xl border p-4 text-left transition-colors",
        active ? "border-flame bg-flame/[0.07]" : "border-ink/10 bg-paper-3 hover:border-ink/30",
      )}
    >
      {children}
    </button>
  );
}

/** Lets links such as /tools?tool=compress open a specific tool. */
function ToolFromUrl({ onTool }: { onTool: (id: ToolId) => void }) {
  const wanted = useSearchParams().get("tool");
  // Flatten PDF used to be called Protect PDF; old links still open it.
  const tool = wanted === "protect" ? "flatten" : wanted;
  const handled = useRef<string | null>(null);
  useEffect(() => {
    // Development runs effects twice, which would drop a handed-over file.
    if (tool === handled.current) return;
    handled.current = tool;
    if (isToolId(tool)) onTool(tool);
    // Only react to the URL changing, not to the parent re-rendering.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);
  return null;
}

/**
 * AI clean-up for a text result (PDF to TXT/Markdown/CSV, OCR). The result
 * text opens in an editor; the AI proposes a cleaned version — through the
 * server engine when the text fits one request, in the browser otherwise —
 * and nothing is downloaded until the person keeps the proposal.
 */
function AiTextPanel({ name, url }: { name: string; url: string }) {
  const [text, setText] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [proposal, setProposal] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    try {
      const response = await fetch(url);
      setText(await response.text());
      setProposal(null);
      setNote("Loaded. Ask for a clean-up, then review the proposal before downloading.");
    } catch {
      setNote("That result could not be opened as text here.");
    } finally {
      setBusy(false);
    }
  };

  const propose = async (ask: string) => {
    const trimmed = ask.trim();
    if (text === null || !trimmed || busy) return;
    setBusy(true);
    setNote("");
    let next: string | null = null;
    let message = "";
    if (text.length <= 19000) {
      try {
        const response = await fetch("/api/ai/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            instruction: trimmed,
            scope: "selection",
            selectedIds: ["tool-text"],
            pages: [
              {
                pageIndex: 0,
                blocks: [{ id: "tool-text", text, fontSize: 11 }],
              },
            ],
          }),
        });
        if (response.ok) {
          const data = (await response.json()) as {
            edits?: Array<{ blockId: string; text?: string }>;
            message?: string;
          };
          next = data.edits?.find((edit) => edit.blockId === "tool-text")
            ?.text ?? null;
          message = data.message ?? "";
        }
      } catch {
        next = null;
      }
    }
    if (next === null) {
      const local = localAsk(
        trimmed,
        [{ id: "tool-text", text, fontSize: 11 }],
        "selection",
      );
      next = local.edits[0]?.text ?? null;
      message = local.message;
    }
    setBusy(false);
    if (next === null || next === text) {
      setProposal(null);
      setNote(message || "No changes were needed for that request.");
    } else {
      setProposal(next);
      setNote(message);
    }
  };

  const downloadCleaned = () => {
    if (text === null) return;
    const ext = name.match(/\.(txt|md|csv)$/i)?.[0] ?? ".txt";
    const file = textFile(text, `${fileStem(name).replace(/-ai$/, "")}-ai${ext}`);
    const objectUrl = URL.createObjectURL(file.blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = file.name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
  };

  const words = (value: string) => value.match(/\S+/g)?.length ?? 0;

  return (
    <div className="w-full rounded-xl border border-ink/10 bg-white/60 p-3 text-left">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
          <Icon name="sparkles.webp" size={18} />
          Polish this text with AI
        </p>
        {text === null ? (
          <button
            type="button"
            onClick={() => void load()}
            disabled={busy}
            className="inline-flex min-h-9 cursor-pointer items-center rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-paper transition-colors hover:bg-flame disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Opening…" : "Open result text"}
          </button>
        ) : (
          <button
            type="button"
            onClick={downloadCleaned}
            className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-paper transition-colors hover:bg-flame"
          >
            <Icon name="download.webp" size={16} />
            Download cleaned text
          </button>
        )}
      </div>

      {text !== null ? (
        <>
          <textarea
            aria-label="Tool result text"
            value={text}
            rows={9}
            spellCheck
            onChange={(event) => {
              setText(event.target.value);
              setProposal(null);
            }}
            className="mt-2.5 w-full resize-y rounded-xl border border-ink/10 bg-white px-3 py-2.5 text-[13px] leading-6 text-ink outline-none focus:border-flame/60"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {QUICK_ACTIONS.map((action) => (
              <button
                key={action.label}
                type="button"
                title={action.instruction}
                disabled={busy || !text.trim()}
                onClick={() => void propose(action.instruction)}
                className="cursor-pointer rounded-full border border-ink/15 bg-white px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-flame/60 hover:text-flame disabled:cursor-not-allowed disabled:opacity-40"
              >
                {action.label}
              </button>
            ))}
          </div>
          <form
            className="mt-2 flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void propose(instruction);
            }}
          >
            <input
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder="Or type an instruction, e.g. keep every number, just fix grammar"
              aria-label="Instruction for AI text clean-up"
              maxLength={600}
              className="min-w-0 flex-1 rounded-full border border-ink/15 bg-white px-3.5 py-2 text-[13px] text-ink outline-none placeholder:text-soft/70 focus:border-flame/60"
            />
            <button
              type="submit"
              disabled={busy || !instruction.trim() || !text.trim()}
              className="inline-flex min-h-9 flex-none cursor-pointer items-center rounded-full bg-flame px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? "Thinking…" : "Propose edits"}
            </button>
          </form>

          {proposal !== null && text !== null ? (
            <div className="mt-3 rounded-xl border border-flame/30 bg-flame/[0.05] p-3">
              <div className="flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-[0.16em] text-soft">
                <span>Proposed clean-up</span>
                <span>
                  {words(text)} → {words(proposal)} words
                </span>
              </div>
              {note ? (
                <p className="mt-1.5 text-xs leading-5 text-ink/80">{note}</p>
              ) : null}
              <pre className="thin-scrollbar mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-white p-2.5 font-sans text-[12px] leading-5 text-ink">
                {proposal}
              </pre>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setText(proposal);
                    setProposal(null);
                    setNote("Kept. Download the cleaned text when ready.");
                  }}
                  className="min-h-10 cursor-pointer rounded-full bg-flame px-4 text-sm font-semibold text-white transition-colors hover:bg-ink"
                >
                  Keep changes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProposal(null);
                    setNote("Proposal rejected — the text is unchanged.");
                  }}
                  className="min-h-10 cursor-pointer rounded-full border border-ink/20 px-4 text-sm font-medium text-ink transition-colors hover:border-ink/50"
                >
                  Reject
                </button>
              </div>
            </div>
          ) : note ? (
            <p className="mt-2 text-xs leading-5 text-soft" aria-live="polite">
              {note}
            </p>
          ) : null}
        </>
      ) : note ? (
        <p className="mt-2 text-xs leading-5 text-soft" aria-live="polite">
          {note}
        </p>
      ) : null}
    </div>
  );
}

export function ToolsHub() {
  const [activeTool, setActiveTool] = useState<ToolId>("merge");
  const [files, setFiles] = useState<File[]>([]);
  const [secondFiles, setSecondFiles] = useState<File[]>([]);
  const [option, setOption] = useState("");
  const [option2, setOption2] = useState("");
  const [busy, setBusy] = useState(false);
  /** What a slow tool is up to, shown on its button. */
  const [progress, setProgress] = useState("");
  // Goes up when the tool or the file changes, so a slow run knows to stop.
  const runRef = useRef(0);
  const [message, setMessage] = useState<{ kind: "success" | "warning" | "error" | "info"; text: string; dismissed?: boolean } | null>(null);
  // What the tool made. It's only saved to the device if you press Download.
  const [result, setResult] = useState<{ name: string; size: number; url: string; picture: boolean; share: NamedFile[] } | null>(null);
  const resultUrl = useRef<string | null>(null);
  const resultRef = useRef<HTMLDivElement | null>(null);
  const [sharing, setSharing] = useState<NamedFile[] | null>(null);
  const router = useRouter();
  const [formFields, setFormFields] = useState<FormFieldDetail[]>([]);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const signatureRef = useRef<HTMLCanvasElement | null>(null);
  const strokeRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const signedRef = useRef(false);
  const panelRef = useRef<HTMLElement | null>(null);

  const activeDef = useMemo(() => TOOLS.find((t) => t.id === activeTool) ?? TOOLS[0], [activeTool]);
  const categories = useMemo(() => [...new Set(TOOLS.map((t) => t.category))], []);

  /** `parts` is what to share when the download is a ZIP of several files. */
  const offer = (file: NamedFile | null, parts?: NamedFile[]) => {
    if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
    resultUrl.current = file ? URL.createObjectURL(file.blob) : null;
    setResult(
      file && resultUrl.current
        ? { name: file.name, size: file.blob.size, url: resultUrl.current, picture: /\.(jpe?g|png)$/i.test(file.name), share: parts ?? [file] }
        : null,
    );
    // Bring the Share and Download buttons into view.
    if (file) requestAnimationFrame(() => resultRef.current?.scrollIntoView({ block: "nearest" }));
  };

  useEffect(
    () => () => {
      if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
    },
    [],
  );

  const resetTool = (id: ToolId) => {
    runRef.current += 1;
    setProgress("");
    offer(null);
    setSharing(null);
    setActiveTool(id);
    setFiles([]);
    setSecondFiles([]);
    setOption("");
    setOption2("");
    setMessage(null);
    setFormFields([]);
    setFormValues({});
    signedRef.current = false;
  };

  const openTool = (id: ToolId) => {
    resetTool(id);
    // The panel sits below the full tool grid, so bring it into view.
    requestAnimationFrame(() => panelRef.current?.scrollIntoView({ block: "start" }));
  };

  // A picked form fills from its own fields, drawn where they sit on the
  // page — no separate "find fields" step before the controls appear.
  useEffect(() => {
    if (activeTool !== "fillform" || !files[0]) return;
    let live = true;
    void (async () => {
      try {
        const detailed = await listFormFieldsDetailed(await readFileBuffer(files[0]));
        if (live) {
          setFormFields(detailed);
          setFormValues({});
        }
      } catch {
        if (live) setFormFields([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [activeTool, files]);

  const signaturePoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      id: event.pointerId,
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  // Joins successive points, so a quick stroke stays a line instead of a row of dots.
  const inkTo = (canvas: HTMLCanvasElement, from: { x: number; y: number }, to: { x: number; y: number }) => {
    const context = canvas.getContext("2d");
    if (!context) return;
    context.strokeStyle = "#16211c";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
    signedRef.current = true;
  };

  const endStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (strokeRef.current?.id === event.pointerId) strokeRef.current = null;
  };

  const clearSignature = () => {
    const canvas = signatureRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    signedRef.current = false;
  };

  const pickFiles = (list: FileList | null, setter: (f: File[]) => void, accept?: string) => {
    if (!list) return;
    runRef.current += 1;
    setProgress("");
    // The picker’s `accept` is a hint people can switch off (“All files”);
    // anything of the wrong kind, or too large to work on safely in a tab,
    // is turned away here with a reason, not left to fail inside a tool.
    const picked = [...list];
    const kept = picked.filter(
      (file) => (!accept || matchesAccept(file, accept)) && file.size <= MAX_TOOL_BYTES,
    );
    setter(kept);
    // The last result belongs to the last file.
    offer(null);
    setMessage(
      kept.length < picked.length
        ? {
            kind: "warning",
            text: `Skipped ${picked.length - kept.length} file${picked.length - kept.length === 1 ? "" : "s"} — ${
              kept.length === 0
                ? "this tool doesn’t take those, or they’re over 25 MB."
                : "wrong kind for this tool, or over 25 MB."
            }`,
          }
        : null,
    );
    setFormFields([]);
    setFormValues({});
  };

  const run = async () => {
    const job = runRef.current;
    setBusy(true);
    setMessage(null);
    offer(null);
    try {
      const first = files[0];
      const name = first ? fileStem(first.name) : "docunfold-tool";
      const buffer = first ? await readFileBuffer(first) : null;
      const type = first ? sourceTypeOf(first) : null;

      // A JPG or PNG goes through the same edit and comes back as a picture.
      if (first && type && type !== "application/pdf" && PICTURE_TOOLS.includes(activeTool)) {
        const stamp = activeTool === "esign" ? await signature() : null;
        if (activeTool === "addimage" && secondFiles.length === 0) throw new Error("Choose the image to add.");
        const blob = await editPicture(first, type, (pdf) =>
          activeTool === "rotate"
            ? rotatePdf(pdf, Number(option || "90"))
            : activeTool === "watermark"
              ? addWatermark(pdf, option || "DRAFT")
              : activeTool === "annotate"
                ? annotatePdf(pdf, option || "Note")
                : activeTool === "addimage"
                  ? addImageToPdf(pdf, secondFiles[0])
                  : signPdf(pdf, stamp!),
        );
        const suffix = { rotate: "rotated", watermark: "watermarked", annotate: "annotated", addimage: "with-image", esign: "signed" };
        offer({ blob, name: `${name}-${suffix[activeTool as keyof typeof suffix]}.${type === "image/png" ? "png" : "jpg"}` });
        setMessage({ kind: "success", text: "Your picture is ready." });
        return;
      }

      switch (activeTool) {
        case "editimage": {
          if (!first) throw new Error("Choose a JPG or PNG first.");
          if (!type || type === "application/pdf") throw new Error("Choose a JPG or PNG picture.");
          if (first.size > MAX_FILE_BYTES) throw new Error(`That picture is ${formatBytes(first.size)}. The editor handles files up to 12 MB.`);
          setHandoff({ file: first });
          router.push("/workspace");
          break;
        }
        case "merge": {
          if (files.length < 2) throw new Error("Choose at least two PDFs to merge.");
          const bytes = await mergePdfs(files);
          offer(bytesFile(bytes, "merged.pdf"));
          setMessage({ kind: "success", text: `Merged ${plural(files.length, "PDF")}.` });
          break;
        }
        case "split": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const parts = await splitPdf(buffer);
          const { default: JSZip } = await import("jszip");
          const zip = new JSZip();
          for (const part of parts) zip.file(part.name, part.bytes);
          const blob = await zip.generateAsync({ type: "uint8array" });
          offer(bytesFile(blob, `${name}-split.zip`, "application/zip"), parts.map((part) => bytesFile(part.bytes, `${name}-${part.name}`)));
          setMessage({ kind: "success", text: `Split into ${plural(parts.length, "PDF")}.` });
          break;
        }
        case "extract": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const { PDFDocument } = await import("pdf-lib");
          const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
          const keep = parsePageNumbers(option || "1", src.getPageCount());
          if (keep.length === 0) throw new Error("No valid pages in that list.");
          const bytes = await extractPages(buffer, keep);
          offer(bytesFile(bytes, `${name}-extracted.pdf`));
          setMessage({ kind: "success", text: `Extracted ${plural(keep.length, "page")}.` });
          break;
        }
        case "remove": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const { PDFDocument } = await import("pdf-lib");
          const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
          const remove = parsePageNumbers(option || "1", src.getPageCount());
          const bytes = await removePages(buffer, remove);
          offer(bytesFile(bytes, `${name}-removed.pdf`));
          setMessage({ kind: "success", text: `Removed ${plural(remove.length, "page")}.` });
          break;
        }
        case "rearrange": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const { PDFDocument } = await import("pdf-lib");
          const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
          const listed = parsePageOrder(option, src.getPageCount());
          if (listed.length === 0) throw new Error("Type the new order, for example 3, 1, 2.");
          // Pages left off the list follow in their old order.
          const bytes = await reorderPages(buffer, [...listed, ...src.getPageIndices().filter((i) => !listed.includes(i))]);
          offer(bytesFile(bytes, `${name}-reordered.pdf`));
          setMessage({ kind: "success", text: "Pages reordered." });
          break;
        }
        case "rotate": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const degreesValue = Number(option || "90");
          const bytes = await rotatePdf(buffer, degreesValue);
          offer(bytesFile(bytes, `${name}-rotated.pdf`));
          setMessage({ kind: "success", text: `Rotated by ${degreesValue}°.` });
          break;
        }
        case "resize": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const preset = option || "a4";
          const size = preset === "letter" ? { w: 612, h: 792 } : preset === "a5" ? { w: 420, h: 595 } : { w: 595, h: 842 };
          const bytes = await resizePdf(buffer, size.w, size.h);
          offer(bytesFile(bytes, `${name}-resized.pdf`));
          setMessage({ kind: "success", text: `Resized to ${preset.toUpperCase()}.` });
          break;
        }
        case "compress":
        case "flatten": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const analyzed = await analyzePdf(buffer, undefined, { readScans: false });
          const images: Record<number, string> = {};
          for (const [index, page] of analyzed.pages.entries()) {
            if (page.sourcePageIndex !== null) images[page.sourcePageIndex] = "";
          }
          const rendered = await renderPdfPages(buffer, analyzed.pages.map((p) => p.sourcePageIndex).filter((i): i is number => i !== null));
          Object.assign(images, rendered.images);
          const made = (await exportDocument({ pages: analyzed.pages, images, title: name, format: "pdf" })).file;
          // Re-rendering a small text PDF as pictures makes it bigger, not
          // smaller. A “compressed” file that grew is a broken promise, so
          // fall back to trimming the original’s insides and say so.
          if (activeTool === "compress" && made.blob.size >= buffer.byteLength) {
            const { PDFDocument } = await import("pdf-lib");
            const trimmed = await (await PDFDocument.load(buffer, { ignoreEncryption: true })).save({ useObjectStreams: true });
            offer(bytesFile(trimmed, `${name}-compressed.pdf`));
            setMessage({
              kind: "info",
              text: "This PDF was already too small to shrink by re-rendering its pages, so its insides were trimmed instead — nothing was rasterized.",
            });
          } else {
            offer(made);
            setMessage({ kind: "success", text: activeTool === "flatten" ? "Flattened PDF ready — text is no longer selectable." : "Compressed PDF ready." });
          }
          break;
        }
        case "pagenumbers": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const bytes = await addPageNumbers(buffer, option || "bottom-center");
          offer(bytesFile(bytes, `${name}-numbered.pdf`));
          setMessage({ kind: "success", text: "Page numbers added." });
          break;
        }
        case "watermark": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const bytes = await addWatermark(buffer, option || "DRAFT");
          offer(bytesFile(bytes, `${name}-watermarked.pdf`));
          setMessage({ kind: "success", text: "Watermark added." });
          break;
        }
        case "removewatermark": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const bytes = await coverWatermark(buffer);
          offer(bytesFile(bytes, `${name}-cleaned.pdf`));
          setMessage({ kind: "info", text: "Covered the most common watermark areas. For stubborn watermarks, use Annotate to cover them precisely." });
          break;
        }
        case "annotate": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const bytes = await annotatePdf(buffer, option || "Note");
          offer(bytesFile(bytes, `${name}-annotated.pdf`));
          setMessage({ kind: "success", text: "Annotation added." });
          break;
        }
        case "addimage": {
          if (!buffer || secondFiles.length === 0) throw new Error("Choose a PDF and an image.");
          const bytes = await addImageToPdf(buffer, secondFiles[0]);
          offer(bytesFile(bytes, `${name}-with-image.pdf`));
          setMessage({ kind: "success", text: "Image added to the first page." });
          break;
        }
        case "table": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const rows = (option || "Name,Value\nAlpha,1\nBeta,2").split("\n").map((line) => line.split(",").map((c) => c.trim()));
          const bytes = await insertTablePdf(buffer, rows);
          offer(bytesFile(bytes, `${name}-table.pdf`));
          setMessage({ kind: "success", text: "Table added on a new last page." });
          break;
        }
        case "esign": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const bytes = await signPdf(buffer, await signature());
          offer(bytesFile(bytes, `${name}-signed.pdf`));
          setMessage({ kind: "success", text: "Signed PDF ready." });
          break;
        }
        case "fillform": {
          if (!buffer) throw new Error("Choose a PDF first.");
          if (formFields.length === 0) {
            setMessage({ kind: "info", text: "No AcroForm fields were found in this PDF. You can still add text in the workspace editor, or build fields with Create Fillable Form." });
            break;
          }
          const bytes = await fillForm(buffer, formValues);
          offer(bytesFile(bytes, `${name}-filled.pdf`));
          setMessage({ kind: "success", text: `Filled PDF ready — ${plural(formFields.length, "field")} filled.` });
          break;
        }
        case "createform": {
          setMessage({ kind: "info", text: "Place fields on the page below, then export the fillable PDF from there." });
          break;
        }
        case "templates":
        case "bulkfill":
        case "extractdata":
        case "markup":
        case "redact":
        case "protect": {
          setMessage({ kind: "info", text: "This tool works in its panel below the file picker." });
          break;
        }
        case "ocr": {
          if (!buffer) throw new Error("Choose a PDF first.");
          setProgress("Getting ready…");
          const worker = await createOcrWorker();
          const texts: string[] = [];
          try {
            await forEachPdfPage(buffer, async (canvas, index, total) => {
              if (runRef.current !== job) return false;
              setProgress(`Reading page ${index + 1} of ${total}…`);
              const { data } = await worker.recognize(canvas);
              texts.push(`--- Page ${index + 1} ---\n${data.text}`);
            });
          } finally {
            await worker.terminate();
          }
          if (runRef.current !== job) return;
          offer(textFile(texts.join("\n\n"), `${name}-ocr.txt`));
          setMessage({ kind: "success", text: `OCR complete for ${plural(texts.length, "page")}.` });
          break;
        }
        case "pdf2word":
        case "pdf2txt":
        case "pdf2md": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const analyzed = await analyzePdf(buffer);
          const { images } = await renderPdfPages(buffer, analyzed.pages.map((p) => p.sourcePageIndex).filter((i): i is number => i !== null));
          const format = activeTool === "pdf2word" ? "docx" : activeTool === "pdf2md" ? "md" : "txt";
          offer((await exportDocument({ pages: analyzed.pages, images, title: name, format })).file);
          setMessage({ kind: "success", text: "Conversion ready." });
          break;
        }
        case "pdf2csv": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const analyzed = await analyzePdf(buffer);
          const rows = ["page,block,text,fontSize,fontFamily"];
          analyzed.pages.forEach((page, pageIndex) => {
            page.blocks.forEach((block, blockIndex) => {
              const cell = `"${block.text.replace(/"/g, '""').replace(/\n/g, " ")}"`;
              rows.push(`${pageIndex + 1},${blockIndex + 1},${cell},${block.fontSize},${block.fontFamily}`);
            });
          });
          offer(textFile(rows.join("\n"), `${name}.csv`, "text/csv;charset=utf-8"));
          setMessage({ kind: "success", text: "CSV ready." });
          break;
        }
        case "pdf2ppt": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const analyzed = await analyzePdf(buffer);
          const { default: PptxGenJS } = await import("pptxgenjs");
          const pptx = new PptxGenJS();
          for (const page of analyzed.pages) {
            const slide = pptx.addSlide();
            const text = page.blocks.map((b) => b.text).join("\n\n").slice(0, 4000) || "Blank page";
            slide.addText(text, { x: 0.5, y: 0.5, w: 9, h: 4.5, fontSize: 14 });
          }
          offer({ blob: (await pptx.write({ outputType: "blob" })) as Blob, name: `${name}.pptx` });
          setMessage({ kind: "success", text: "PowerPoint ready." });
          break;
        }
        case "pdf2jpg":
        case "pdf2png": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const { PDFDocument } = await import("pdf-lib");
          const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
          const { images } = await renderPdfPages(buffer, src.getPageIndices());
          const { default: JSZip } = await import("jszip");
          const zip = new JSZip();
          const kind = activeTool === "pdf2jpg" ? "jpg" : "png";
          const pictures: NamedFile[] = [];
          for (const [index, url] of Object.entries(images)) {
            let picture: Blob;
            if (kind === "jpg") {
              picture = await (await fetch(url)).blob();
            } else {
              const img = new Image();
              img.src = url;
              await img.decode();
              const canvas = document.createElement("canvas");
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;
              canvas.getContext("2d")?.drawImage(img, 0, 0);
              const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
              if (!png) throw new Error("Your browser couldn’t save that page.");
              picture = png;
            }
            const page = `page-${Number(index) + 1}.${kind}`;
            zip.file(page, picture);
            pictures.push({ blob: picture, name: `${name}-${page}` });
          }
          const blob = await zip.generateAsync({ type: "uint8array" });
          offer(bytesFile(blob, `${name}-${kind}.zip`, "application/zip"), pictures);
          setMessage({ kind: "success", text: "Images packed into a ZIP." });
          break;
        }
        case "word2pdf": {
          if (!buffer) throw new Error("Choose a Word file first.");
          const mammoth = await import("mammoth");
          const { value } = await mammoth.extractRawText({ arrayBuffer: buffer });
          const { jsPDF } = await import("jspdf");
          const doc = new jsPDF({ unit: "pt", format: "letter" });
          doc.setFont("helvetica", "normal");
          doc.setFontSize(11);
          const safe = writableText(value || "(empty document)");
          const lines = doc.splitTextToSize(safe.text, 500) as string[];
          let y = 56;
          for (const line of lines) {
            if (y > 740) { doc.addPage(); y = 56; }
            doc.text(line, 56, y);
            y += 15;
          }
          offer(bytesFile(doc.output("arraybuffer") as unknown as Uint8Array, `${name}.pdf`));
          setMessage(safe.lost ? { kind: "warning", text: `Word converted to PDF. ${LOST_CHARACTERS}` } : { kind: "success", text: "Word converted to PDF." });
          break;
        }
        case "ppt2pdf": {
          if (!buffer) throw new Error("Choose a PowerPoint file first.");
          const { default: JSZip } = await import("jszip");
          const zip = await JSZip.loadAsync(buffer);
          const slideFiles = Object.keys(zip.files)
            .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
            // By number, so that slide 2 doesn't come after slide 10.
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
          if (slideFiles.length === 0) throw new Error("No slides were found in that file — is it a PowerPoint (.pptx) file?");
          const texts: string[] = [];
          for (const file of slideFiles) {
            const xml = new DOMParser().parseFromString((await zip.file(file)?.async("string")) ?? "", "application/xml");
            // A line per paragraph. A word can be split between a paragraph's runs.
            const lines = [...xml.getElementsByTagName("a:p")].map((paragraph) =>
              [...paragraph.getElementsByTagName("*")]
                .map((node) => (node.tagName === "a:t" ? node.textContent : node.tagName === "a:br" ? "\n" : ""))
                .join(""),
            );
            texts.push(lines.filter((line) => line.trim()).join("\n"));
          }
          const { jsPDF } = await import("jspdf");
          const doc = new jsPDF({ unit: "pt", format: "letter" });
          doc.setFont("helvetica", "normal");
          doc.setFontSize(11);
          let lost = false;
          texts.forEach((text, index) => {
            if (index > 0) doc.addPage();
            const safe = writableText(text || "(empty slide)");
            lost ||= safe.lost;
            const lines = doc.splitTextToSize(safe.text, 500) as string[];
            let y = 56;
            for (const line of lines) {
              if (y > 740) { doc.addPage(); y = 56; }
              doc.text(line, 56, y);
              y += 15;
            }
          });
          offer(bytesFile(doc.output("arraybuffer") as unknown as Uint8Array, `${name}.pdf`));
          setMessage({ kind: lost ? "warning" : "success", text: `Converted ${plural(texts.length, "slide")} to PDF.${lost ? ` ${LOST_CHARACTERS}` : ""}` });
          break;
        }
        case "excel2pdf": {
          if (!buffer) throw new Error("Choose an Excel file first.");
          const XLSX = await import("xlsx");
          const workbook = XLSX.read(buffer, { type: "array", cellNF: true });
          const { jsPDF } = await import("jspdf");
          const doc = new jsPDF({ unit: "pt", format: "letter" });
          doc.setFont("helvetica", "normal");
          doc.setFontSize(9);
          let y = 56;
          let written = 0;
          let lost = false;
          // A row too wide for the page carries on underneath, indented.
          const write = (line: string) => {
            const safe = writableText(line);
            lost ||= safe.lost;
            (doc.splitTextToSize(safe.text, 486) as string[]).forEach((piece, index) => {
              if (y > 740) { doc.addPage(); y = 56; }
              doc.text(piece, index === 0 ? 56 : 70, y);
              y += 13;
            });
          };
          workbook.SheetNames.forEach((sheetName, sheetIndex) => {
            if (sheetIndex > 0) { doc.addPage(); y = 56; }
            write(sheetName);
            y += 7;
            const sheet = workbook.Sheets[sheetName];
            for (const cell of Object.values(sheet)) {
              // Excel shortens a long plain number to 4.11111E+15, losing digits.
              if (cell?.t === "n" && cell.z === "General" && /E[+-]/.test(cell.w ?? "")) cell.w = String(cell.v);
            }
            // raw: false gives cells as they look in Excel: dates and money, not bare numbers.
            const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, defval: "", raw: false });
            let gap = false;
            for (const row of rows) {
              const cells = row.map(String);
              while (cells.length > 0 && !cells[cells.length - 1]) cells.pop();
              if (cells.length === 0) {
                gap = true;
                continue;
              }
              if (gap) y += 13; // one blank line, however long the gap
              gap = false;
              write(cells.join("  |  "));
              written += 1;
            }
          });
          offer(bytesFile(doc.output("arraybuffer") as unknown as Uint8Array, `${name}.pdf`));
          setMessage({ kind: lost ? "warning" : "success", text: `Converted ${plural(written, "row")} to PDF.${lost ? ` ${LOST_CHARACTERS}` : ""}` });
          break;
        }
        case "jpg2pdf":
        case "png2pdf": {
          if (files.length === 0) throw new Error("Choose images first.");
          const { jsPDF } = await import("jspdf");
          let doc: InstanceType<typeof jsPDF> | null = null;
          for (const file of files) {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.src = url;
            await img.decode();
            const orientation = img.naturalWidth > img.naturalHeight ? "landscape" : "portrait";
            if (!doc) doc = new jsPDF({ orientation, unit: "pt", format: [img.naturalWidth, img.naturalHeight] });
            else doc.addPage([img.naturalWidth, img.naturalHeight], orientation);
            doc.addImage(url, file.type === "image/png" ? "PNG" : "JPEG", 0, 0, img.naturalWidth, img.naturalHeight);
            URL.revokeObjectURL(url);
          }
          if (doc) offer(bytesFile(doc.output("arraybuffer") as unknown as Uint8Array, `${fileStem(files[0].name)}.pdf`));
          setMessage({ kind: "success", text: "Images converted to PDF." });
          break;
        }
        case "share": {
          if (!first || !type) throw new Error("Choose a PDF, JPG, or PNG first.");
          // Apps go by the ending, which some phones leave off.
          const ending = type === "application/pdf" ? "pdf" : type === "image/png" ? "png" : "jpg";
          setSharing([{ blob: first, name: /\.(pdf|jpe?g|png)$/i.test(first.name) ? first.name : `${first.name}.${ending}` }]);
          break;
        }
        default:
          throw new Error("That tool isn’t wired up yet.");
      }
    } catch (error) {
      setMessage({ kind: "error", text: getErrorMessage(error) });
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  async function signature(): Promise<ArrayBuffer> {
    const canvas = signatureRef.current;
    if (!canvas || !signedRef.current) throw new Error("Draw your signature first.");
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Couldn’t capture the signature.");
    return blob.arrayBuffer();
  }

  const needsSecondFile = activeTool === "addimage";
  // These tools carry their own file pickers (a form plus a CSV, a template
  // library), so the generic picker and run button would only mislead.
  const selfContainedTools = ["bulkfill", "extractdata", "templates", "markup", "redact", "protect"].includes(activeTool);
  const [accept, takes] =
    TAKES[activeTool] ?? (PICTURE_TOOLS.includes(activeTool) ? [".pdf,.jpg,.jpeg,.png", "PDF, JPG, or PNG"] : [".pdf", "PDF"]);
  const multiFile = ["merge", "jpg2pdf", "png2pdf"].includes(activeTool);
  // The icon of the one kind the tool takes, or a folder when it takes several.
  const kinds = new Set(accept.split(",").map((ending) => fileIcon(ending)));
  const takesIcon = kinds.size === 1 ? [...kinds][0] : "folder.webp";

  return (
    <div className="min-h-screen bg-paper">
      <Suspense fallback={null}>
        <ToolFromUrl onTool={openTool} />
      </Suspense>
      <header className="sticky top-0 z-40 border-b border-ink/10 bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8">
          <Brand />
          <nav className="hidden items-center gap-6 text-sm text-soft md:flex" aria-label="Main">
            <Link href="/" className="hover:text-ink">Home</Link>
            <Link href="/workspace" className="hover:text-ink">Workspace</Link>
            <Link href="/tools" className="font-medium text-ink">Tools</Link>
          </nav>
          <Link href="/workspace" className="inline-flex h-10 items-center rounded-full bg-ink px-4 text-sm font-medium text-paper hover:bg-flame">Open workspace</Link>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-12 sm:px-8">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-soft">DocUnfold tools</p>
        <h1 className="mt-4 max-w-3xl font-serif text-[clamp(2.4rem,5vw,4rem)] leading-[0.98] tracking-[-0.035em] text-ink">
          Every PDF job, one quiet place.
        </h1>
        <p className="mt-4 max-w-2xl text-[16px] leading-[1.7] text-soft">
          Merge, split, convert, sign, compress, and more — without uploading your files to a dozen different sites.
        </p>

        <div className="mt-10 space-y-8">
          {categories.map((category) => (
            <section key={category}>
              <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-soft">{category}</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {TOOLS.filter((t) => t.category === category).map((tool) => (
                  <ToolButton key={tool.id} active={activeTool === tool.id} onClick={() => openTool(tool.id)}>
                    <span className="flex items-center gap-3">
                      <Icon name={tool.icon} size={40} />
                      <span className="min-w-0">
                        <span className="block font-serif text-[17px] leading-6 text-ink">{tool.title}</span>
                        <span className="block text-xs leading-5 text-soft">{tool.blurb}</span>
                      </span>
                    </span>
                  </ToolButton>
                ))}
              </div>
            </section>
          ))}
        </div>

        <section ref={panelRef} id="tool-panel" className="card-shadow mt-10 scroll-mt-20 rounded-[28px] border border-ink/10 bg-paper-3 p-5 sm:p-7" aria-label={`${activeDef.title} panel`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-4">
              <Icon name={activeDef.icon} size={60} />
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-flame">{activeDef.category}</p>
                <h2 className="mt-2 font-serif text-[2rem] leading-none tracking-[-0.025em] text-ink">{activeDef.title}</h2>
                <p className="mt-2 text-sm leading-6 text-soft">{activeDef.blurb}</p>
              </div>
            </div>
            {selfContainedTools ? null : (
              <span className="rounded-full border border-ink/10 bg-paper px-3 py-1 text-xs text-soft">{files.length} file{files.length === 1 ? "" : "s"} selected</span>
            )}
          </div>

          {selfContainedTools ? null : (
          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <label className="block rounded-2xl border-2 border-dashed border-ink/20 bg-paper/60 p-5 text-center">
              <Icon name={takesIcon} size={40} />
              <span className="mt-2 block text-sm font-medium text-ink">{multiFile ? "Choose files" : "Choose file"}</span>
              <span className="mt-1 block text-xs text-soft">{files.length > 0 ? files.map((f) => f.name).join(", ") : takes}</span>
              <input
                // A new field per tool, so it can't keep showing a cleared file.
                key={activeTool}
                type="file"
                multiple={multiFile}
                accept={accept}
                className="mt-3 block w-full text-xs text-soft"
                onChange={(event) => pickFiles(event.target.files, setFiles, accept)}
              />
            </label>

            {needsSecondFile ? (
              <label className="block rounded-2xl border-2 border-dashed border-ink/20 bg-paper/60 p-5 text-center">
                <Icon name="folder.webp" size={40} />
                <span className="mt-2 block text-sm font-medium text-ink">Choose image</span>
                <span className="mt-1 block text-xs text-soft">{secondFiles.length > 0 ? secondFiles[0].name : "JPG or PNG"}</span>
                <input key={activeTool} type="file" accept="image/png,image/jpeg" className="mt-3 block w-full text-xs text-soft" onChange={(event) => pickFiles(event.target.files, setSecondFiles, "image/png,image/jpeg")} />
              </label>
            ) : (
              <div className="rounded-2xl border border-ink/10 bg-paper/60 p-5">
                <p className="text-sm font-medium text-ink">Options</p>
                {activeTool === "extract" || activeTool === "remove" || activeTool === "rearrange" ? (
                  <input value={option} onChange={(e) => setOption(e.target.value)} placeholder={activeTool === "rearrange" ? "New order, e.g. 3, 1, 2" : "Pages, e.g. 1, 3-5"} className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm outline-none focus:border-flame/50" />
                ) : activeTool === "rotate" ? (
                  <select value={option} onChange={(e) => setOption(e.target.value)} className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm">
                    <option value="90">90° clockwise</option>
                    <option value="180">180°</option>
                    <option value="270">270° clockwise</option>
                  </select>
                ) : activeTool === "resize" ? (
                  <select value={option} onChange={(e) => setOption(e.target.value)} className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm">
                    <option value="a4">A4</option>
                    <option value="letter">Letter</option>
                    <option value="a5">A5</option>
                  </select>
                ) : activeTool === "watermark" || activeTool === "annotate" ? (
                  <input value={option} onChange={(e) => setOption(e.target.value)} placeholder={activeTool === "watermark" ? "Watermark text" : "Annotation text"} className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm outline-none focus:border-flame/50" />
                ) : activeTool === "table" ? (
                  <textarea value={option} onChange={(e) => setOption(e.target.value)} rows={4} placeholder={"Name,Value\nAlpha,1"} className="mt-3 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 py-2 text-sm outline-none focus:border-flame/50" />
                ) : activeTool === "pagenumbers" ? (
                  <select value={option} onChange={(e) => setOption(e.target.value)} className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm">
                    <option value="bottom-center">Bottom center</option>
                    <option value="bottom-right">Bottom right</option>
                    <option value="bottom-left">Bottom left</option>
                  </select>
                ) : (
                  <p className="mt-3 text-xs leading-5 text-soft">{activeTool === "editimage" ? "Your picture opens in the editor. Click any line to change it, then press Share or Download." : activeTool === "share" ? "The file goes to the app you choose as it is. It isn’t uploaded by this site." : activeTool === "createform" ? "Click the page below to place fields — text, checkboxes, dropdowns, dates, signatures — then export." : "No extra options needed for this tool."}</p>
                )}
              </div>
            )}
          </div>

          )}
          {activeTool === "esign" ? (
            <div className="mt-4 rounded-2xl border border-ink/10 bg-paper/60 p-4">
              <p className="text-sm font-medium text-ink">Draw your signature</p>
              <canvas
                ref={signatureRef}
                width={640}
                height={240}
                aria-label="Signature pad. Draw with a mouse, finger, or pen."
                // The CSS shape matches the bitmap, so strokes aren't stretched.
                // touch-none keeps a finger from scrolling the page instead.
                className="mt-3 aspect-[8/3] w-full max-w-xl cursor-crosshair touch-none select-none rounded-xl border border-ink/10 bg-white"
                onPointerDown={(event) => {
                  if (!event.isPrimary || event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  // Hidden, not removed: a shorter page would shift the pad mid-stroke.
                  setMessage((current) => (current?.kind === "error" ? { ...current, dismissed: true } : current));
                  const point = signaturePoint(event);
                  strokeRef.current = point;
                  inkTo(event.currentTarget, point, { x: point.x + 0.01, y: point.y });
                }}
                onPointerMove={(event) => {
                  const last = strokeRef.current;
                  if (!last || last.id !== event.pointerId) return;
                  const point = signaturePoint(event);
                  inkTo(event.currentTarget, last, point);
                  strokeRef.current = point;
                }}
                onPointerUp={endStroke}
                onPointerCancel={endStroke}
                onLostPointerCapture={endStroke}
              />
              <button type="button" onClick={clearSignature} className="mt-2 block text-xs font-medium text-soft hover:text-ink">Clear signature</button>
            </div>
          ) : null}

          {activeTool === "fillform" ? (
            <FormFillPanel
              file={files[0] ?? null}
              fields={formFields}
              values={formValues}
              onChange={(fieldName, value) => setFormValues((current) => ({ ...current, [fieldName]: value }))}
            />
          ) : null}

          {activeTool === "createform" ? (
            <FormCreator
              file={files[0] ?? null}
              onExported={(madeFile, message) => {
                offer(madeFile);
                setMessage({ kind: "success", text: message });
              }}
            />
          ) : null}

          {activeTool === "templates" ? (
            <TemplatesPanel
              onUse={(templateFile) => {
                openTool("fillform");
                setFiles([templateFile]);
              }}
            />
          ) : null}

          {activeTool === "bulkfill" ? (
            <BulkFillPanel
              onExported={(madeFile, message, parts) => {
                offer(madeFile, parts);
                setMessage({ kind: "success", text: message });
              }}
            />
          ) : null}

          {activeTool === "extractdata" ? (
            <ExtractPanel
              onExported={(madeFile, message) => {
                offer(madeFile);
                setMessage({ kind: "success", text: message });
              }}
            />
          ) : null}

          {activeTool === "markup" ? (
            <MarkupPanel
              onExported={(madeFile, message) => {
                offer(madeFile);
                setMessage({ kind: "success", text: message });
              }}
            />
          ) : null}

          {activeTool === "redact" ? (
            <RedactPanel
              onExported={(madeFile, message) => {
                offer(madeFile);
                setMessage({ kind: "success", text: message });
              }}
            />
          ) : null}

          {activeTool === "protect" ? (
            <ProtectPanel
              onExported={(madeFile, message) => {
                offer(madeFile);
                setMessage({ kind: "success", text: message });
              }}
            />
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            {activeTool !== "createform" && !selfContainedTools ? (
              <button type="button" onClick={() => void run()} disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-paper hover:bg-flame disabled:opacity-50">
                {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="run.webp" size={20} />}
                {busy ? progress || "Working…" : activeTool === "editimage" ? "Open in editor" : activeTool === "share" ? "Share file" : activeTool === "fillform" ? "Download filled PDF" : "Run tool"}
              </button>
            ) : null}
            {message ? (
              <p role={message.kind === "error" ? "alert" : "status"} className={cn("flex items-start gap-2 rounded-xl border px-3 py-2 text-sm leading-6", message.kind === "error" ? "border-flame/30 bg-flame/[0.06] text-ink" : "border-ink/10 bg-paper text-ink", message.dismissed && "invisible")}>
                <Icon name={message.kind === "error" || message.kind === "warning" ? "warning.webp" : "check.webp"} size={18} className="mt-[3px]" />
                {message.text}
              </p>
            ) : null}
          </div>

          {result ? (
            <div ref={resultRef} className="mt-4 flex scroll-mb-4 flex-col items-start gap-3 rounded-2xl border border-moss/30 bg-moss/[0.06] p-4">
              <div className="flex max-w-full flex-wrap gap-2">
                <button type="button" onClick={() => setSharing(result.share)} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-flame px-6 py-2 text-sm font-semibold text-white hover:bg-ink">
                  <Icon name="share.webp" size={22} />
                  Share
                </button>
                <a href={result.url} download={result.name} className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full bg-ink px-5 py-2 text-sm font-semibold text-paper hover:bg-flame">
                  <Icon name="download.webp" size={22} />
                  <span className="min-w-0 break-all">Download {result.name}</span>
                </a>
              </div>
              <p className="flex items-center gap-1.5 text-xs text-soft">
                <Icon name={fileIcon(result.name)} size={22} />
                {formatBytes(result.size)}
              </p>
              {result.picture ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={result.url} alt="The edited picture" className="max-h-80 max-w-full rounded-xl border border-ink/10 bg-white" />
              ) : null}
              {/\.(txt|md|csv)$/i.test(result.name) ? (
                <AiTextPanel key={result.url} name={result.name} url={result.url} />
              ) : null}
            </div>
          ) : null}
        </section>

        <p className="mt-8 max-w-3xl text-xs leading-5 text-soft">
          Tools run in your browser where possible. OCR, watermark removal, and flattening are intentionally simple: OCR recognizes English text, watermark removal covers common areas, and flattening turns pages into pictures so text can’t be selected. Protect PDF sets one in your browser. Text results (TXT, Markdown, CSV, OCR) can be polished with AI before you download them. For precise editing, use the workspace editor. Form Templates keeps blank forms in this browser, and Bulk Fill packs one filled PDF per spreadsheet row.
        </p>
      </main>
      {sharing ? <ShareDialog prepare={async () => ({ files: sharing })} onClose={() => setSharing(null)} /> : null}
    </div>
  );
}
