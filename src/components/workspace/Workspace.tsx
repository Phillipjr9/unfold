"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Brand } from "@/components/Brand";
import { Icon } from "@/components/Icon";
import { ShareDialog, type ToShare } from "@/components/ShareDialog";
import {
  clamp,
  cn,
  fileStem,
  formatBytes,
  getFontLabel,
  isTypingTarget,
  newId,
  normalizeHexColor,
  plural,
  timeAgo,
} from "@/lib/format";
import { ACCEPTED_FILES, downloadFile, fileIcon, sourceTypeOf, type NamedFile } from "@/lib/files";
import { releaseDocumentFonts, restandFonts, type DocumentFont } from "@/lib/fonts/document";
import { fontsVersion, matchLibraryFamily, registerLibraryFaces, subscribeFonts } from "@/lib/fonts/library";
import { resolveFont } from "@/lib/fonts/resolve";
import { addFont, FONT_FILES, isFontFile, removeFont, restoreFonts } from "@/lib/fonts/user";
import type { Composed } from "@/lib/image/compose";
import { displaySizeOf } from "@/lib/fonts/layout";
import { analyzeImage, decodePicture, displayImage } from "@/lib/image/import";
import { sizeInFont } from "@/lib/image/resize";
import { exportDocument, type ExportFormat } from "@/lib/pdf/export";
import { analyzePdf, renderPdfPages } from "@/lib/pdf/import";
import { takeHandoff } from "@/lib/pending-file";
import { signatureBlockIds } from "@/lib/signature";
import {
  type AiEdit,
  type AiScope,
  type AiStatus,
  type AskResponse,
  type BlockStyle,
  type PageState,
  type ProjectDetail,
  type ProjectSummary,
  type RevisionDetail,
  type RevisionSummary,
  type SourceType,
  type TextBlock,
  type TextLine,
  MAX_FILE_BYTES,
  MAX_PAGES,
} from "@/lib/types";
import { apiFetch, apiJson, createProject, savesInBrowser } from "@/lib/workspace-client";
import { Inspector } from "./Inspector";
import {
  buildSegments,
  proposalEditText,
  proposalEditWillChange,
} from "./proposal";
import { PageCanvas } from "./PageCanvas";
import { ProjectSidebar } from "./ProjectSidebar";
import type { AiMessage, AiProposal, BlockStylePatch } from "./types";

type BusyState = { label: string; percent?: number };
type NoticeKind = "success" | "error" | "info";
/** `file` offers what was just made, in case the browser didn't save it by itself. */
type Notice = { kind: NoticeKind; text: string; file?: { url: string; name: string } };

const FALLBACK_AI_STATUS: AiStatus = {
  engine: "ai",
  label: "DocUnfold AI",
  generative: false,
  hint: "The included AI tools handle polish, proofreading, tone, shortening, summaries, plain language, lists, casing, styling, find-and-replace, and date changes (shift, set, re-year, or reformat every date) — keeping numbers or names when asked. Plain questions about the document (“when does this expire?”) are answered by quoting the matching line. Connect an AI key on the server for freeform rewrites, drafting, and translation.",
};

type ExportOption = {
  format: ExportFormat;
  label: string;
  icon: string;
  hint: string;
};

const PICTURE_OPTIONS: Partial<Record<SourceType, ExportOption>> = {
  "image/jpeg": {
    format: "jpg",
    label: "JPEG image",
    icon: "file-jpg.svg",
    hint: "Your picture at full size, with the edits set in place.",
  },
  "image/png": {
    format: "png",
    label: "PNG image",
    icon: "file-png.svg",
    hint: "Your picture at full size, with the edits set in place.",
  },
};

const EXPORT_OPTIONS: ExportOption[] = [
  {
    format: "pdf",
    label: "PDF",
    icon: "file-pdf.svg",
    hint: "Layout preserved, and text stays selectable.",
  },
  {
    format: "docx",
    label: "Word document",
    icon: "file-word.svg",
    hint: "A clean, reflowable .docx for editing in Word.",
  },
  {
    format: "md",
    label: "Markdown",
    icon: "file-md.svg",
    hint: "Headings, bullets, and paragraphs kept simple.",
  },
  {
    format: "txt",
    label: "Plain text",
    icon: "file-txt.svg",
    hint: "Just the words, with no styling at all.",
  },
];

function stampNow(): number {
  return Date.now();
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "Something went wrong. Please try again.";
}

const sameFamily = (a: string, b: string | undefined) =>
  a.toLowerCase().replace(/[^a-z0-9]/g, "") === (b ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Slight letter spacing only fits a block's printed font to its printed width,
 * so it is dropped with that font. Wide spacing is part of the design. A font
 * matched to a picture can need more fitting than one the file names.
 */
function spacingFor(block: TextBlock, next: Pick<TextBlock, "fontFamily" | "docFont">) {
  const same = (font: Pick<TextBlock, "fontFamily" | "docFont">) =>
    font.docFont || next.docFont ? font.docFont === next.docFont : font.fontFamily === next.fontFamily;
  if (block.original && same(block.original)) return block.original.letterSpacing;
  if (same(block)) return block.letterSpacing;
  return Math.abs(block.letterSpacing ?? 0) < (block.ocr ? 0.1 : 0.05) ? undefined : block.letterSpacing;
}

/**
 * Apply a font the AI asked for, using the document's own face when it has
 * that family, and leaving the block alone when it is already set in it.
 */
function withRequestedFont(block: TextBlock, style: Partial<BlockStyle>, fonts: DocumentFont[]) {
  const wanted = style.fontName ?? getFontLabel(style.fontFamily);
  if (sameFamily(wanted, block.fontName)) {
    return { fontFamily: block.fontFamily, fontName: block.fontName, docFont: block.docFont };
  }
  const own = fonts.find((font) => sameFamily(font.family, wanted));
  const next = {
    fontFamily: style.fontFamily as string,
    fontName: own?.family ?? style.fontName,
    docFont: own?.key,
  };
  return { ...next, letterSpacing: spacingFor(block, next) };
}

/** New text starts out looking like the body of the page it is added to. */
function bodyStyle(page: PageState) {
  const body = page.blocks
    .filter((block) => !block.isNew && block.originalText.trim())
    .sort((a, b) => b.originalText.length - a.originalText.length)[0];
  if (!body) return null;
  const style = body.original ?? body;
  return {
    fontFamily: style.fontFamily,
    fontName: style.fontName,
    docFont: style.docFont,
    fontSize: clamp(style.fontSize, 8, 32),
    color: style.color,
  };
}

function syncBlock(block: TextBlock): TextBlock {
  if (block.isNew) return { ...block, edited: true };
  const origin = block.original;
  const styleIsOriginal =
    !origin ||
    (block.fontSize === origin.fontSize &&
      block.fontFamily === origin.fontFamily &&
      (block.fontName ?? "") === (origin.fontName ?? "") &&
      (block.docFont ?? "") === (origin.docFont ?? "") &&
      (block.letterSpacing ?? 0) === (origin.letterSpacing ?? 0) &&
      block.bold === origin.bold &&
      block.italic === origin.italic &&
      block.color === origin.color &&
      block.align === origin.align &&
      block.lineHeight === origin.lineHeight);
  return {
    ...block,
    edited: block.text !== block.originalText || !styleIsOriginal,
  };
}

function toSummary(project: ProjectDetail): ProjectSummary {
  return {
    id: project.id,
    title: project.title,
    fileName: project.fileName,
    fileSize: project.fileSize,
    pageCount: project.pageCount,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

function titleFromFileName(name: string): string {
  const base = fileStem(name).replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!base) return "Untitled document";
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function IconButton({
  label,
  title,
  onClick,
  disabled = false,
  active = false,
  tone = "light",
  className,
  children,
}: {
  label: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  /** Dark chrome (header, toolbar) versus the light page surfaces. */
  tone?: "light" | "dark";
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active || undefined}
      className={cn(
        "inline-flex h-9 w-9 flex-none items-center justify-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-35",
        tone === "dark"
          ? active
            ? "border-flame bg-flame text-white"
            : "border-white/15 bg-white/[0.06] text-paper hover:border-white/40 hover:bg-white/[0.1]"
          : active
            ? "border-ink bg-ink text-paper"
            : "border-ink/12 bg-paper-3/70 text-ink hover:border-ink/35 hover:bg-paper-3",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** One button on the floating page-tool strip that rides the canvas edge. */
function StripButton({
  label,
  title,
  onClick,
  disabled = false,
  active = false,
  danger = false,
  children,
}: {
  label: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      aria-pressed={active || undefined}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-10 w-10 flex-none cursor-pointer items-center justify-center rounded-xl transition-colors disabled:cursor-not-allowed disabled:opacity-35",
        active
          ? "bg-flame text-white"
          : danger
            ? "text-paper/65 hover:bg-flame/20 hover:text-[#ffa27d]"
            : "text-paper/65 hover:bg-white/10 hover:text-paper",
      )}
    >
      {children}
    </button>
  );
}

/**
 * A slim status pill, never a full-page modal: work going on must not cover
 * the page being worked on. A picture being read is shown by ScanSurface.
 */
function BusyOverlay({ busy }: { busy: BusyState }) {
  return (
    <div
      className="pointer-events-none fixed left-1/2 top-4 z-[70] w-[min(92vw,340px)] -translate-x-1/2"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="rounded-2xl border border-ink/10 bg-paper-3/95 px-4 py-3 shadow-xl">
        <div className="flex items-center gap-2.5">
          <span className="spinner flex-none text-flame" aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate text-[13px] font-medium leading-5">{busy.label}</p>
          {typeof busy.percent === "number" ? (
            <span className="flex-none text-[12px] tabular-nums text-soft">
              {clamp(busy.percent, 0, 100)}%
            </span>
          ) : null}
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-ink/10">
          {typeof busy.percent === "number" ? (
            <div
              className="h-full rounded-full bg-flame transition-[width] duration-[240ms] ease-[cubic-bezier(.22,.8,.2,1)] motion-reduce:transition-none"
              style={{ width: `${clamp(busy.percent, 4, 100)}%` }}
            />
          ) : (
            <div className="h-full w-1/3 animate-pulse rounded-full bg-flame motion-reduce:animate-none motion-reduce:w-full motion-reduce:opacity-60" />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The uploaded picture itself, being scanned: a beam travels down it as the
 * reading advances (over a slow step it keeps sweeping), so opening a picture
 * looks like the picture is being read — not like the page is loading.
 */
function ScanSurface({ scan }: { scan: { url: string; percent: number; label: string } }) {
  const percent = clamp(scan.percent, 0, 100);
  const corner = "absolute h-6 w-6 border-flame";
  return (
    <div
      className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-ink/[0.08] px-4"
      role="status"
      aria-live="polite"
      aria-label={`Scanning the picture: ${scan.label}`}
    >
      <div>
        <div className="relative inline-block shadow-2xl">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={scan.url} alt="" className="block max-h-[74vh] w-auto max-w-[92vw] bg-white" />
          <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
            <div
              className="absolute inset-x-0 transition-[top] duration-[240ms] ease-[cubic-bezier(.22,.8,.2,1)] motion-reduce:transition-none"
              style={{ top: `${percent}%` }}
            >
              <div className="h-[3px] w-full bg-flame shadow-[0_0_16px_3px_rgba(229,84,43,0.55)]" />
              <div className="h-14 w-full bg-gradient-to-b from-flame/[0.16] to-transparent" />
            </div>
            <span className={`${corner} left-2 top-2 border-l-[3px] border-t-[3px]`} />
            <span className={`${corner} right-2 top-2 border-r-[3px] border-t-[3px]`} />
            <span className={`${corner} bottom-2 left-2 border-b-[3px] border-l-[3px]`} />
            <span className={`${corner} bottom-2 right-2 border-b-[3px] border-r-[3px]`} />
          </div>
        </div>
        <p className="mt-3 text-center text-[13px] font-medium text-ink">
          <span className="inline-block max-w-full rounded-full bg-paper-3/95 px-3.5 py-1.5 shadow-lg ring-1 ring-ink/10">
            {scan.label} <span className="tabular-nums text-soft">{percent}%</span>
          </span>
        </p>
      </div>
    </div>
  );
}

function Toast({
  notice,
  onDismiss,
}: {
  notice: Notice;
  onDismiss: () => void;
}) {
  const picture = notice.kind === "error" ? "warning.webp" : notice.kind === "success" ? "check.webp" : "sparkles.webp";
  return (
    <div
      role={notice.kind === "error" ? "alert" : "status"}
      className={cn(
        "fixed bottom-5 left-4 right-4 z-[80] flex max-w-sm items-start gap-3 rounded-2xl border px-4 py-3 text-sm leading-6 shadow-2xl sm:left-auto sm:right-5",
        notice.kind === "error"
          ? "border-flame/30 bg-[#fff8f4] text-ink"
          : "border-ink/12 bg-paper-3 text-ink",
      )}
    >
      <Icon name={picture} size={22} className="mt-px" />
      <p className="min-w-0 flex-1">
        {notice.text}
        {notice.file ? (
          <a
            href={notice.file.url}
            download={notice.file.name}
            className="mt-2 flex w-fit max-w-full items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-paper hover:bg-flame"
          >
            <Icon name="download.webp" size={18} />
            <span className="truncate">Download {notice.file.name}</span>
          </a>
        ) : null}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="mt-0.5 rounded-full p-0.5 text-soft transition-colors hover:text-ink"
      >
        <Icon name="close.webp" size={14} />
      </button>
    </div>
  );
}

export function Workspace() {
  // Data -------------------------------------------------------------------
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [pages, setPages] = useState<PageState[]>([]);
  const pagesRef = useRef<PageState[]>([]);
  const projectIdRef = useRef<string | null>(null);
  // The imported file: untouched PDF pages are copied from it, and pictures
  // are exported at its full size.
  const sourceRef = useRef<ArrayBuffer | null>(null);
  // The same, for drawing a PDF's page again when its own words have moved.
  const [pdfSource, setPdfSource] = useState<ArrayBuffer | null>(null);
  // The imported picture, for drawing its page again at full size.
  const [pictureFile, setPictureFile] = useState<ArrayBuffer | null>(null);
  const [sourceType, setSourceType] = useState<SourceType>("application/pdf");
  const [pictureSource, setPictureSource] = useState<{ data: ArrayBuffer; type: string } | null>(null);
  const [fonts, setFonts] = useState<DocumentFont[]>([]);
  const [pageImages, setPageImages] = useState<Record<number, string>>({});
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [revisions, setRevisions] = useState<RevisionSummary[]>([]);

  // History ----------------------------------------------------------------
  const pastRef = useRef<PageState[][]>([]);
  const futureRef = useRef<PageState[][]>([]);
  const txRef = useRef(false);
  const txSnapshotRef = useRef(false);
  const [historyState, setHistoryState] = useState({
    canUndo: false,
    canRedo: false,
  });

  // Interface --------------------------------------------------------------
  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [busy, setBusy] = useState<BusyState | null>(null);
  /** The picture currently being read, shown under the scanning beam. */
  const [scanState, setScanState] = useState<{ url: string; percent: number; label: string } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const noticeFileRef = useRef<string | null>(null);
  const [inBrowser, setInBrowser] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState<ExportFormat | null>(null);
  const [sharing, setSharing] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [availWidth, setAvailWidth] = useState(0);
  const [addTextMode, setAddTextMode] = useState(false);
  // How the changed text of a picture was last drawn, for the font note.
  const [composed, setComposed] = useState<Map<string, Composed> | null>(null);
  // The size changed text is set at on screen, where it was shrunk to stay in its place.
  const [fitted, setFitted] = useState<{ of: unknown; sizes: Map<string, number> } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [mobileFilesOpen, setMobileFilesOpen] = useState(false);
  // Something worth knowing about how the file on screen was read.
  const [docNotice, setDocNotice] = useState<string | null>(null);

  // AI ---------------------------------------------------------------------
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMessage, setAiMessage] = useState<AiMessage | null>(null);
  /** Edits the AI proposed but the person has not applied yet. */
  const [aiProposal, setAiProposal] = useState<AiProposal | null>(null);
  const [aiScope, setAiScope] = useState<AiScope>("document");
  const [aiInstruction, setAiInstruction] = useState("");
  /** An edit typed on the home page, waiting for its document to open. */
  const [queuedEdit, setQueuedEdit] = useState<{ projectId: string; instruction: string } | null>(null);
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [restoringRevisionId, setRestoringRevisionId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  // Set when the font picker was opened from a block's font list.
  const fontForBlockRef = useRef(false);
  // Changes when the user adds or removes a font, which redraws the screen.
  const userFontsVersion = useSyncExternalStore(subscribeFonts, fontsVersion, () => 0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const suppressSaveRef = useRef(false);

  // Derived ----------------------------------------------------------------
  const currentProject =
    projects.find((project) => project.id === projectId) ?? null;
  const activePage =
    pages.find((page) => page.id === activePageId) ?? pages[0] ?? null;
  const activePageIndex = activePage
    ? pages.findIndex((page) => page.id === activePage.id)
    : -1;
  const selectedBlock =
    activePage && selectedBlockId
      ? activePage.blocks.find((block) => block.id === selectedBlockId) ?? null
      : null;
  const hasDocument = Boolean(projectId && activePage);
  const isBusy = busy !== null;
  const fitScale =
    activePage && availWidth > 0
      ? Math.min(1, availWidth / activePage.width)
      : 1;
  const displayScale = activePage ? clamp(fitScale * zoom, 0.15, 4) : 1;
  // The stacks themselves live in refs so edits never re-render for
  // bookkeeping. Only this small availability flag is React state, and it is
  // refreshed from event handlers, never read from refs during render.
  const canUndo = historyState.canUndo;
  const canRedo = historyState.canRedo;

  // The page as its editor last set it: blocks may stand elsewhere, or be drawn smaller, than they are stored.
  const [displayed, setDisplayed] = useState<{ of: unknown; page: PageState } | null>(null);
  const reportDisplayed = useCallback(
    (set: PageState) => {
      setDisplayed((was) => (was && was.of === activePage && was.page.blocks.length === set.blocks.length && set.blocks.every((block, index) => block === was.page.blocks[index]) ? was : { of: activePage, page: set }));
    },
    [activePage],
  );
  // The size a block's letters are drawn at: smaller than its size where its words were shrunk to stay in their place.
  const shownAs = useCallback(
    (block: TextBlock | null) => {
      if (!block) return block;
      const shown = displayed?.of === activePage ? (displayed.page.blocks.find((each) => each.id === block.id) ?? block) : block;
      // What was typed is offered as typed, not with the size its words were set at to stay in their place.
      return shown.fittedSize === undefined ? shown : { ...shown, fontSize: block.fontSize };
    },
    [displayed, activePage],
  );
  // A size the user types is used as it is, also where the words had been set smaller to stay in their place.
  const chosenSizeOf = useCallback((block: TextBlock) => {
    const { fittedSize, ...rest } = block;
    if (block.fittedSize !== undefined) rest.fontSize = Math.min(block.fontSize, block.fittedSize);
    return rest;
  }, []);
  // Words set smaller to stay in their place are said so: the size they were printed in, where they are.
  const fittedFromOf = (block: TextBlock) => {
    const set = chosenSizeOf(block);
    const shown = shownAs(block);
    // Words set afresh in their place say so too: smaller, or as large as they were printed.
    const smaller = shown?.reset ? (shown.fittedSize ?? Infinity) : Math.min(shown?.fittedSize ?? Infinity, fitted?.of === activePage ? (fitted.sizes.get(block.id) ?? Infinity) : Infinity);
    return smaller < set.fontSize - 0.05 ? set.fontSize : undefined;
  };
  const drawnSizeOf = (block: TextBlock, drawn?: number) => {
    const shown = shownAs(block);
    const chosen = chosenSizeOf(block).fontSize;
    // Words set afresh where a picture's printed ones could not take them: the size they are set at.
    const setAfresh = shown?.reset ? (shown.fittedSize ?? shown.displaySize ?? drawn) : undefined;
    if (setAfresh !== undefined) return Math.min(chosen, setAfresh);
    return Math.min(chosen, drawn ?? Infinity, shown?.fittedSize ?? Infinity, shown?.displaySize ?? displaySizeOf(block));
  };
  const reportFitted = useCallback(
    (sizes: Map<string, number>) => {
      setFitted((was) => {
        if (was && was.sizes.size === sizes.size && [...sizes].every(([id, size]) => was.sizes.get(id) === size)) return was;
        return { of: activePage, sizes };
      });
    },
    [activePage],
  );

  // Helpers ----------------------------------------------------------------
  const refreshHistoryFlags = () => {
    setHistoryState({
      canUndo: pastRef.current.length > 0,
      canRedo: futureRef.current.length > 0,
    });
  };

  const showNotice = (kind: NoticeKind, text: string, made?: NamedFile) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    if (noticeFileRef.current) URL.revokeObjectURL(noticeFileRef.current);
    noticeFileRef.current = made ? URL.createObjectURL(made.blob) : null;
    setNotice({ kind, text, file: made && { url: noticeFileRef.current!, name: made.name } });
    noticeTimerRef.current = window.setTimeout(
      () => {
        setNotice(null);
        noticeTimerRef.current = null;
      },
      made ? 30000 : kind === "error" ? 7000 : 5000,
    );
  };

  const applyPages = (
    updater: (previous: PageState[]) => PageState[],
    options: { record?: boolean } = {},
  ) => {
    const previous = pagesRef.current;
    const next = updater(previous);
    if (next === previous) return;

    if (options.record !== false) {
      if (!txRef.current) {
        pastRef.current = [...pastRef.current.slice(-59), previous];
        futureRef.current = [];
      } else if (!txSnapshotRef.current) {
        pastRef.current = [...pastRef.current.slice(-59), previous];
        futureRef.current = [];
        txSnapshotRef.current = true;
      }
    }

    pagesRef.current = next;
    setPages(next);
    refreshHistoryFlags();
  };

  const beginTransaction = () => {
    if (txRef.current) return;
    txRef.current = true;
    txSnapshotRef.current = false;
  };

  const endTransaction = () => {
    txRef.current = false;
    txSnapshotRef.current = false;
  };

  // Stable callbacks: they only touch refs and state setters, which lets the
  // keyboard shortcut effect depend on them without re-subscribing.
  const flagHistory = useCallback(() => {
    setHistoryState({
      canUndo: pastRef.current.length > 0,
      canRedo: futureRef.current.length > 0,
    });
  }, []);

  const undo = useCallback(() => {
    const previous = pastRef.current.pop();
    if (!previous) return;
    txRef.current = false;
    txSnapshotRef.current = false;
    futureRef.current = [pagesRef.current, ...futureRef.current.slice(0, 59)];
    pagesRef.current = previous;
    setPages(previous);
    flagHistory();
    setAddTextMode(false);
  }, [flagHistory]);

  const redo = useCallback(() => {
    const next = futureRef.current.shift();
    if (!next) return;
    txRef.current = false;
    txSnapshotRef.current = false;
    pastRef.current = [...pastRef.current.slice(-59), pagesRef.current];
    pagesRef.current = next;
    setPages(next);
    flagHistory();
    setAddTextMode(false);
  }, [flagHistory]);

  const loadRevisions = async (targetProjectId: string) => {
    try {
      const data = await apiJson<{ revisions: RevisionSummary[] }>(
        `/api/projects/${targetProjectId}/revisions`,
      );
      setRevisions(data.revisions);
    } catch {
      setRevisions([]);
    }
  };

  const adoptProject = (
    project: ProjectDetail,
    images: Record<number, string>,
    source: ArrayBuffer,
    type: SourceType,
    documentFonts: DocumentFont[],
  ) => {
    sourceRef.current = source;
    setPictureFile(type === "application/pdf" ? null : source);
    setPdfSource(type === "application/pdf" ? source : null);
    setPictureSource(type === "application/pdf" ? null : { data: source, type });
    setSourceType(type);
    setFonts(documentFonts);
    releaseDocumentFonts(documentFonts);
    pastRef.current = [];
    futureRef.current = [];
    txRef.current = false;
    txSnapshotRef.current = false;

    pagesRef.current = project.pages;
    projectIdRef.current = project.id;
    suppressSaveRef.current = true;

    setPages(project.pages);
    setPageImages(images);
    setProjectId(project.id);
    setTitleDraft(project.title);
    setActivePageId(project.pages[0]?.id ?? null);
    setSelectedBlockId(null);
    setAddTextMode(false);
    setZoom(1);
    setAiMessage(null);
    setAiProposal(null);
    setAiInstruction("");
    setAiScope("document");
    setDocNotice(null);
    setExportOpen(false);
    setMobileFilesOpen(false);
    setSaveState("saved");
    refreshHistoryFlags();

    setProjects((previous) => {
      const summary = toSummary(project);
      const exists = previous.some((item) => item.id === summary.id);
      return exists
        ? previous.map((item) => (item.id === summary.id ? summary : item))
        : [summary, ...previous];
    });

    void loadRevisions(project.id);
  };

  const clearEditor = () => {
    pagesRef.current = [];
    projectIdRef.current = null;
    sourceRef.current = null;
    setPictureFile(null);
    setPdfSource(null);
    setPictureSource(null);
    setFonts([]);
    releaseDocumentFonts([]);
    pastRef.current = [];
    futureRef.current = [];
    txRef.current = false;
    txSnapshotRef.current = false;
    suppressSaveRef.current = false;
    setPages([]);
    setPageImages({});
    setProjectId(null);
    setTitleDraft("");
    setActivePageId(null);
    setSelectedBlockId(null);
    setRevisions([]);
    setAiMessage(null);
    setAiProposal(null);
    setAiInstruction("");
    setAiScope("document");
    setAddTextMode(false);
    setDocNotice(null);
    setSaveState("saved");
    setExportOpen(false);
    setMobileFilesOpen(false);
    refreshHistoryFlags();
  };

  const openProject = async (targetId: string) => {
    if (busy) return;
    setMobileFilesOpen(false);
    setBusy({ label: "Reopening your document…" });
    try {
      const detail = await apiJson<{ project: ProjectDetail }>(
        `/api/projects/${targetId}`,
      );
      const project = detail.project;
      if (!project.pages || project.pages.length === 0) {
        throw new Error("That document doesn’t contain any editable pages.");
      }

      const response = await apiFetch(`/api/projects/${targetId}/file`);
      if (!response.ok) {
        throw new Error(
          "The original file couldn’t be loaded, so page previews are unavailable.",
        );
      }
      const stored = response.headers.get("content-type")?.split(";")[0];
      const type: SourceType = stored === "image/jpeg" || stored === "image/png" ? stored : "application/pdf";
      const buffer = await response.arrayBuffer();
      let images: Record<number, string>;
      let documentFonts: DocumentFont[] = [];
      if (type === "application/pdf") {
        const indices = Array.from({ length: MAX_PAGES }, (_, index) => index);
        ({ images, fonts: documentFonts } = await renderPdfPages(buffer, indices, (percent, label) =>
          setBusy({ percent, label }),
        ));
      } else {
        const bitmap = await decodePicture(buffer, type);
        images = { 0: displayImage(bitmap) };
        bitmap.close();
      }
      adoptProject(project, images, buffer, type, documentFonts);
    } catch (error) {
      showNotice("error", getErrorMessage(error));
    } finally {
      setBusy(null);
      setLoadingWorkspace(false);
    }
  };

  const importBuffer = async (
    buffer: ArrayBuffer,
    fileName: string,
    title: string,
    type: SourceType = "application/pdf",
  ) => {
    if (buffer.byteLength === 0) throw new Error("That file is empty.");
    if (buffer.byteLength > MAX_FILE_BYTES) {
      throw new Error("That file is larger than the 12 MB limit.");
    }

    const picture = type !== "application/pdf";
    setBusy({ label: picture ? "Opening the picture…" : "Opening the PDF…", percent: 2 });
    // The picture itself is shown being scanned, beam synced to the reading,
    // so opening it never looks like the page is merely loading.
    const scanUrl = picture ? URL.createObjectURL(new Blob([buffer], { type })) : null;
    if (scanUrl) setScanState({ url: scanUrl, percent: 2, label: "Opening the picture…" });
    try {
      const progress = (percent: number, label: string) => {
        setBusy({ percent, label });
        setScanState((was) => (was ? { ...was, percent, label } : was));
      };
      const analyzed = picture
        ? { ...(await analyzeImage(buffer, type, progress)), fonts: [], scannedPages: 0, unreadScans: 0 }
        : await analyzePdf(buffer, progress, { rereadUnseen: true });
      if (analyzed.pages.length === 0) {
        throw new Error("No pages were found in that file.");
      }
      const hasText = analyzed.pages.some((page) => page.blocks.length > 0);

      setBusy({ percent: 97, label: "Saving to your workspace…" });
      const project = await createProject(
        { title, fileName, mimeType: type, pages: analyzed.pages },
        buffer,
      );

      const detail: ProjectDetail = { ...project, pages: analyzed.pages };
      adoptProject(detail, analyzed.images, buffer, type, analyzed.fonts);

      // A picture's words were read by OCR, which misreads look-alike
      // characters. The reading is checked straight away — by the included
      // tools when no model is connected — and corrections are offered
      // preview-first, like any other AI edit —
      // the scan's text is never silently overwritten.
      const checkReading = picture && hasText;
      if (checkReading) {
        setQueuedEdit({
          projectId: project.id,
          instruction:
            "This text was read automatically from a picture, so it may contain misreadings. Check every line for likely reading errors: digits read as letters or letters as digits (0/O, 1/l/I, 5/S, 8/B), mangled names, broken dates or amounts, and words no dictionary would produce. Propose a correction only where a reading is genuinely implausible; leave everything else exactly as it is, and never change a number or name that looks internally consistent.",
        });
      }

      if (!hasText) {
        setDocNotice(
          `No text could be read from this ${picture ? "picture" : "file"}. You can still add text on top and download it.`,
        );
        showNotice("info", "No text found — you can still add text and download it.");
      } else if (picture || analyzed.scannedPages > 0) {
        const faces = [
          ...new Set(
            analyzed.pages.flatMap((page) =>
              page.blocks.map((block) => `${block.fontName ?? block.fontFamily}${block.italic ? " italic" : ""} ${block.bold ? "bold" : "regular"}`),
            ),
          ),
        ].slice(0, 4);
        setDocNotice(
          `${picture ? "This is a picture" : "This file has scanned pages"}, so DocUnfold read the words from the image and matched each font by how it looks${faces.length ? ` — ${faces.join(", ")}` : ""}. A picture holds no font file, so this is the closest face in the library; words already in the picture stay as printed. Check the reading before you rely on it.${
            analyzed.unreadScans > 0 ? ` ${plural(analyzed.unreadScans, "scanned page")} couldn’t be read.` : ""}${checkReading ? " DocUnfold AI is checking this reading for misreadings — any corrections will be offered for you to accept or discard." : ""}
          }`,
        );
        showNotice("success", `${fileName} is ready to edit.`);
      } else {
        showNotice("success", `${fileName} is ready to edit.`);
      }
      return project.id;
    } finally {
      setBusy(null);
      setScanState(null);
      if (scanUrl) URL.revokeObjectURL(scanUrl);
      setLoadingWorkspace(false);
    }
  };

  const chooseFontFiles = (forBlock = false) => {
    fontForBlockRef.current = forBlock;
    fontInputRef.current?.click();
  };

  const addFontFiles = async (files: File[]) => {
    const forBlock = fontForBlockRef.current;
    fontForBlockRef.current = false;
    const added: Array<{ id: string; name: string }> = [];
    try {
      for (const file of files) added.push(await addFont(file));
    } catch (error) {
      showNotice("error", getErrorMessage(error));
    }
    const last = added[added.length - 1];
    if (!last) return;
    // Text already in the PDF's copy of this font keeps it; the file fills in.
    const embedded = fonts.find((font) => font.key === selectedBlock?.docFont);
    if (forBlock && matchLibraryFamily(embedded?.family)?.id !== last.id) {
      updateSelectedStyle({ fontFamily: last.id, fontName: last.name });
    }
    if (added.length === files.length) {
      const names = [...new Set(added.map((font) => font.name))].join(", ");
      showNotice("success", `${names} added. It stays in this browser.`);
    }
  };

  const deleteFont = async (id: string, name: string) => {
    if (!window.confirm(`Remove ${name} from this browser? Text set in it will use another font.`)) return;
    await removeFont(id);
  };

  /** Opens a file, and resolves to its project id if it became a document. */
  const handleFile = async (file: File): Promise<string | null> => {
    if (isFontFile(file.name)) {
      await addFontFiles([file]);
      return null;
    }
    const type = sourceTypeOf(file);
    if (!type) {
      showNotice("error", "That file type isn’t supported. Choose a PDF, JPEG, or PNG.");
      return null;
    }
    if (file.size === 0) {
      showNotice("error", "That file is empty.");
      return null;
    }
    if (file.size > MAX_FILE_BYTES) {
      showNotice(
        "error",
        `That file is ${formatBytes(file.size)}. DocUnfold handles files up to 12 MB.`,
      );
      return null;
    }

    try {
      const buffer = await file.arrayBuffer();
      return await importBuffer(buffer, file.name, titleFromFileName(file.name), type);
    } catch (error) {
      showNotice("error", getErrorMessage(error));
      return null;
    }
  };

  const commitTitle = async () => {
    if (!projectId) return;
    const current = projects.find((project) => project.id === projectId);
    const nextTitle = titleDraft.trim();
    if (!nextTitle) {
      setTitleDraft(current?.title ?? "Untitled document");
      return;
    }
    if (current && current.title === nextTitle) return;

    const previousTitle = current?.title ?? "";
    try {
      const data = await apiJson<{ project: ProjectSummary }>(
        `/api/projects/${projectId}`,
        { method: "PATCH", body: JSON.stringify({ title: nextTitle }) },
      );
      setTitleDraft(data.project.title);
      setProjects((previous) =>
        previous.map((project) =>
          project.id === projectId
            ? {
                ...project,
                title: data.project.title,
                updatedAt: data.project.updatedAt,
              }
            : project,
        ),
      );
    } catch (error) {
      setTitleDraft(previousTitle);
      showNotice("error", getErrorMessage(error));
    }
  };

  const selectPage = (pageId: string) => {
    setActivePageId(pageId);
    setSelectedBlockId(null);
    setAddTextMode(false);
    setMobileFilesOpen(false);
  };

  const stepPage = (direction: -1 | 1) => {
    const target = pages[activePageIndex + direction];
    if (!target) return;
    selectPage(target.id);
  };

  const addBlankPage = () => {
    endTransaction();
    if (!activePage) return;
    const newPage: PageState = {
      id: newId("page"),
      sourcePageIndex: null,
      width: activePage.width,
      height: activePage.height,
      background: "#ffffff",
      blocks: [],
    };
    applyPages((previous) => {
      const index = previous.findIndex((page) => page.id === activePage.id);
      if (index < 0) return previous;
      const next = [...previous];
      next.splice(index + 1, 0, newPage);
      return next;
    });
    setActivePageId(newPage.id);
    setSelectedBlockId(null);
    setAddTextMode(false);
  };

  const duplicatePage = () => {
    endTransaction();
    if (!activePage) return;
    const clone: PageState = {
      ...activePage,
      id: newId("page"),
      blocks: activePage.blocks.map((block) => ({
        ...block,
        id: newId("blk"),
        original: block.original ? { ...block.original } : null,
      })),
    };
    applyPages((previous) => {
      const index = previous.findIndex((page) => page.id === activePage.id);
      if (index < 0) return previous;
      const next = [...previous];
      next.splice(index + 1, 0, clone);
      return next;
    });
    setActivePageId(clone.id);
    setSelectedBlockId(null);
    setAddTextMode(false);
  };

  const movePage = (direction: -1 | 1) => {
    endTransaction();
    const working = pagesRef.current;
    const index = working.findIndex((page) => page.id === activePageId);
    const targetIndex = index + direction;
    if (index < 0 || targetIndex < 0 || targetIndex >= working.length) return;
    const targetPageId = working[targetIndex].id;
    applyPages((previous) => {
      const fromIndex = previous.findIndex((page) => page.id === activePageId);
      const toIndex = previous.findIndex((page) => page.id === targetPageId);
      if (fromIndex < 0 || toIndex < 0) return previous;
      const next = [...previous];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };

  const deletePage = () => {
    endTransaction();
    const working = pagesRef.current;
    if (working.length <= 1) {
      showNotice("info", "A document needs at least one page.");
      return;
    }
    const index = working.findIndex((page) => page.id === activePageId);
    if (index < 0) return;
    const next = working.filter((page) => page.id !== activePageId);
    const nextActive = next[index] ?? next[index - 1] ?? next[0] ?? null;
    applyPages(() => next);
    setActivePageId(nextActive?.id ?? null);
    setSelectedBlockId(null);
    setAddTextMode(false);
  };

  const updateSelectedBlock = (
    updater: (block: TextBlock) => TextBlock,
    options: { record?: boolean } = {},
  ) => {
    if (!activePage || !selectedBlockId) return;
    const pageId = activePage.id;
    const blockId = selectedBlockId;
    applyPages(
      (previous) =>
        previous.map((page) =>
          page.id === pageId
            ? {
                ...page,
                blocks: page.blocks.map((block) =>
                  block.id === blockId ? syncBlock(updater(block)) : block,
                ),
              }
            : page,
        ),
      options,
    );
  };

  const updateSelectedText = (text: string) => {
    updateSelectedBlock((block) => ({ ...block, text }));
  };

  // Text typed in place on the page, for the block double-clicked there.
  const updateBlockText = (blockId: string, text: string) => {
    if (!activePage) return;
    const pageId = activePage.id;
    applyPages((previous) =>
      previous.map((page) =>
        page.id === pageId
          ? {
              ...page,
              blocks: page.blocks.map((block) => (block.id === blockId ? syncBlock({ ...block, text }) : block)),
            }
          : page,
      ),
    );
  };

  // The weight and slant read off the rendered page for the block just
  // edited: set on the block and its printed style alike, where neither
  // was chosen in the panel, so later redraws keep the face that matched.
  const correctBlockStyle = (blockId: string, style: { bold?: boolean; italic?: boolean }) => {
    if (!activePage) return;
    const pageId = activePage.id;
    applyPages((previous) =>
      previous.map((page) =>
        page.id === pageId
          ? {
              ...page,
              blocks: page.blocks.map((block) => {
                if (block.id !== blockId || block.isNew || !block.original) return block;
                const bold =
                  style.bold !== undefined && block.bold === block.original.bold && block.bold !== style.bold ? style.bold : undefined;
                const italic =
                  style.italic !== undefined && block.italic === block.original.italic && block.italic !== style.italic
                    ? style.italic
                    : undefined;
                if (bold === undefined && italic === undefined) return block;
                return syncBlock({
                  ...block,
                  ...(bold !== undefined ? { bold } : {}),
                  ...(italic !== undefined ? { italic } : {}),
                  original: {
                    ...block.original,
                    ...(bold !== undefined ? { bold } : {}),
                    ...(italic !== undefined ? { italic } : {}),
                  },
                });
              }),
            }
          : page,
      ),
    );
  };

  // Move a block where its words should stand, keeping it on the page. What was printed there stays where it was
  // printed (`printed`), so the old words are still taken out there when the page is drawn.
  const moveBlock = (blockId: string, dx: number, dy: number) => {
    if (!activePage || (!dx && !dy)) return;
    const pageId = activePage.id;
    const shiftLine = (line: TextLine, mx: number, my: number): TextLine => ({
      ...line,
      x: line.x + mx,
      baseline: line.baseline + my,
      ...(line.top === undefined ? {} : { top: line.top + my }),
      ...(line.words ? { words: line.words.map((word) => ({ ...word, x: word.x + mx })) } : {}),
    });
    applyPages((previous) =>
      previous.map((page) =>
        page.id !== pageId
          ? page
          : {
              ...page,
              blocks: page.blocks.map((block) => {
                if (block.id !== blockId) return block;
                const mx = clamp(dx, -block.x, Math.max(0, page.width - 12 - block.x));
                const my = clamp(dy, -block.y, Math.max(0, page.height - 12 - block.y));
                if (!mx && !my) return block;
                return {
                  ...block,
                  edited: true,
                  x: block.x + mx,
                  y: block.y + my,
                  column: block.column === undefined ? undefined : block.column + mx,
                  limit: undefined,
                  displaySize: undefined,
                  fittedSize: undefined,
                  printed: block.printed?.length
                    ? block.printed
                    : block.lines?.map((line) => ({ ...line, words: line.words?.map((word) => ({ ...word })) })),
                  lines: block.lines?.map((line) => shiftLine(line, mx, my)),
                };
              }),
            },
      ),
    );
  };

  const updateSelectedStyle = (patch: BlockStylePatch) => {
    if (!activePage) return;
    // A picture's words in another font are resized to look as big as before.
    const page = activePage;
    const was = selectedBlock;
    const resize = patch.fontFamily !== undefined && patch.fontSize === undefined && was?.ocr && !was.isNew;
    updateSelectedBlock((block) => {
      const next: TextBlock = { ...block };
      // A size or face chosen now stands in place of one the words were set smaller in.
      if (block.fittedSize !== undefined && (patch.fontSize !== undefined || patch.fontFamily !== undefined)) {
        next.fontSize = Math.min(block.fontSize, block.fittedSize);
        delete next.fittedSize;
        delete next.autoSize;
      }
      // Words set afresh in their place are set the way they were printed once a size or face is chosen for them.
      if (block.reset && (patch.fontSize !== undefined || patch.fontFamily !== undefined)) delete next.reset;

      if (patch.fontSize !== undefined) {
        next.fontSize = clamp(patch.fontSize, 4, 200);
        delete next.displaySize;
      }
      if (patch.fontFamily !== undefined) {
        next.letterSpacing = spacingFor(block, { fontFamily: patch.fontFamily, docFont: patch.docFont });
        next.fontFamily = patch.fontFamily;
        next.fontName = patch.fontName;
        next.docFont = patch.docFont;
      }
      if (patch.fontName !== undefined) next.fontName = patch.fontName;
      if (patch.bold !== undefined) next.bold = patch.bold;
      if (patch.italic !== undefined) next.italic = patch.italic;
      if (patch.color !== undefined) {
        next.color = normalizeHexColor(patch.color, block.color);
      }
      if (patch.lineHeight !== undefined) {
        next.lineHeight = clamp(patch.lineHeight, 1, 2.4);
      }
      if (patch.letterSpacing !== undefined) {
        next.letterSpacing = clamp(patch.letterSpacing, -0.05, 1);
      }

      if (patch.align !== undefined) {
        const alignChanged = patch.align !== block.align;
        next.align = patch.align;
        if (block.isNew && alignChanged) {
          if (next.align === "center") {
            next.x = Math.max(0, (activePage.width - next.width) / 2);
          } else if (next.align === "right") {
            next.x = Math.max(0, activePage.width - next.width - 48);
          }
        }
      }

      // Geometry is fixed for blocks that came from the original page so the
      // repaint always covers the text underneath. New blocks are fully free.
      if (patch.width !== undefined && block.isNew) {
        const maxWidth = Math.max(40, activePage.width - 24);
        const nextWidth = clamp(patch.width, 24, maxWidth);
        const delta = nextWidth - block.width;
        if (block.align === "center") {
          next.x = clamp(block.x - delta / 2, 0, Math.max(0, activePage.width - nextWidth));
        } else if (block.align === "right") {
          next.x = clamp(block.x - delta, 0, Math.max(0, activePage.width - nextWidth));
        } else {
          next.x = clamp(block.x, 0, Math.max(0, activePage.width - nextWidth));
        }
        next.width = nextWidth;
      }

      return next;
    });
    if (!resize || !was) return;
    const chosen = { ...was, fontFamily: patch.fontFamily!, fontName: patch.fontName, docFont: patch.docFont };
    chosen.letterSpacing = spacingFor(was, chosen);
    void sizeInFont(page, was, chosen, fonts).then((fontSize) =>
      applyPages(
        (previous) =>
          previous.map((other) =>
            other.id === page.id
              ? {
                  ...other,
                  blocks: other.blocks.map((block) =>
                    block.id === was.id && block.fontFamily === chosen.fontFamily && block.docFont === chosen.docFont
                      ? syncBlock({ ...block, fontSize, autoSize: fontSize })
                      : block,
                  ),
                }
              : other,
          ),
        { record: false },
      ),
    );
  };

  const resetSelectedBlock = () => {
    endTransaction();
    if (!activePage || !selectedBlock) return;
    if (selectedBlock.isNew) {
      const pageId = activePage.id;
      const blockId = selectedBlock.id;
      applyPages((previous) =>
        previous.map((page) =>
          page.id === pageId
            ? { ...page, blocks: page.blocks.filter((block) => block.id !== blockId) }
            : page,
        ),
      );
      setSelectedBlockId(null);
      return;
    }
    updateSelectedBlock((block) => ({
      ...block,
      text: block.originalText,
      ...(block.original ?? {}),
      isNew: false,
      edited: false,
    }));
  };

  const deleteSelectedBlock = () => {
    endTransaction();
    if (!activePage || !selectedBlock) return;
    if (selectedBlock.isNew) {
      resetSelectedBlock();
      return;
    }
    updateSelectedBlock((block) => ({ ...block, text: "" }));
  };

  const addTextAt = (x: number, y: number) => {
    endTransaction();
    if (!activePage) return;
    const width = clamp(
      Math.min(240, activePage.width - x - 24),
      72,
      Math.max(72, activePage.width - 24),
    );
    const block: TextBlock = {
      id: newId("blk"),
      text: "New text",
      originalText: "",
      x: clamp(x, 0, Math.max(0, activePage.width - width)),
      y: clamp(y, 0, Math.max(0, activePage.height - 24)),
      width,
      height: Math.max(16, (bodyStyle(activePage)?.fontSize ?? 13) * 1.25),
      fontSize: 13,
      fontFamily: "sans",
      bold: false,
      italic: false,
      color: "#16211c",
      ...bodyStyle(activePage),
      background: activePage.background,
      align: "left",
      lineHeight: 1.25,
      isNew: true,
      edited: true,
      original: null,
    };
    const pageId = activePage.id;
    applyPages((previous) =>
      previous.map((page) =>
        page.id === pageId
          ? { ...page, blocks: [...page.blocks, block] }
          : page,
      ),
    );
    setSelectedBlockId(block.id);
    setAddTextMode(false);
  };

  const createRevision = async (
    label: string,
    targetProjectId?: string | null,
  ): Promise<boolean> => {
    const id = targetProjectId ?? projectIdRef.current;
    if (!id) return false;
    try {
      const data = await apiJson<{ revision: RevisionSummary }>(
        `/api/projects/${id}/revisions`,
        {
          method: "POST",
          body: JSON.stringify({
            label: label.slice(0, 140),
            pages: pagesRef.current,
          }),
        },
      );
      setRevisions((previous) =>
        [
          data.revision,
          ...previous.filter((item) => item.id !== data.revision.id),
        ].slice(0, 24),
      );
      return true;
    } catch {
      showNotice("error", "That version snapshot couldn’t be saved.");
      return false;
    }
  };

  /**
   * Land a set of AI edits in the document: a picture's words given another
   * font (and no size) are resized to match, the result becomes undoable,
   * and a version snapshot is saved under the instruction that made it.
   */
  const applyAiEdits = async (
    edits: AiEdit[],
    meta: {
      instruction: string;
      message: string;
      engineLabel: string;
      fallbackReason?: string | null;
    },
    activeProjectId: string,
  ): Promise<boolean> => {
    const editMap = new Map(edits.map((edit) => [edit.blockId, edit] as const));
    const edited = (block: TextBlock) => {
      const edit = editMap.get(block.id);
      if (!edit) return block;
      const next: TextBlock = {
        ...block,
        ...(typeof edit.text === "string" ? { text: edit.text } : {}),
        ...(edit.style ?? {}),
      };
      if (edit.style?.fontFamily !== undefined) {
        Object.assign(next, withRequestedFont(block, edit.style, fonts));
      }
      return syncBlock(next);
    };
    // A picture's words given another font, and no size, are resized to match.
    const sizes = new Map<string, number>();
    for (const page of pagesRef.current) {
      for (const block of page.blocks) {
        const style = editMap.get(block.id)?.style;
        if (!block.ocr || block.isNew || style?.fontFamily === undefined || style.fontSize !== undefined) continue;
        const next = edited(block);
        if (next.fontFamily !== block.fontFamily || next.docFont !== block.docFont) {
          sizes.set(block.id, await sizeInFont(page, block, next, fonts));
        }
      }
    }
    if (projectIdRef.current !== activeProjectId) return false;
    applyPages((previous) =>
      previous.map((page) => ({
        ...page,
        blocks: page.blocks.map((block) => {
          const fontSize = sizes.get(block.id);
          const next = edited(block);
          return fontSize === undefined ? next : syncBlock({ ...next, fontSize, autoSize: fontSize });
        }),
      })),
    );
    setAiMessage({
      role: "assistant",
      text: meta.message,
      engine: meta.engineLabel,
      count: edits.length,
      note:
        meta.fallbackReason && meta.fallbackReason !== meta.message
          ? meta.fallbackReason
          : null,
      at: stampNow(),
    });
    setAiInstruction("");
    await createRevision(`AI · ${meta.instruction}`, activeProjectId);
    return true;
  };

  /** Apply the ticked edits in the pending proposal, skipping stale ones. */
  const acceptAiProposal = async () => {
    if (!aiProposal || aiBusy) return;
    const activeProjectId = projectIdRef.current;
    if (!activeProjectId) return;
    const proposal = aiProposal;
    setAiBusy(true);
    try {
      const currentById = new Map<string, TextBlock>();
      for (const page of pagesRef.current) {
        for (const block of page.blocks) currentById.set(block.id, block);
      }
      const ticked = proposal.edits.filter(proposalEditWillChange);
      const fresh = ticked.filter((edit) => {
        const current = currentById.get(edit.blockId);
        return current !== undefined && current.text === edit.beforeText;
      });
      const stale = ticked.length - fresh.length;
      if (fresh.length === 0) {
        setAiProposal(null);
        setAiMessage({
          role: "assistant",
          text:
            stale > 0
              ? "Those blocks changed after the proposal was made, so nothing was applied. Ask again when you’re ready."
              : "No changes were ticked, so nothing was applied.",
          engine: proposal.engineLabel,
          count: 0,
          at: stampNow(),
        });
        return;
      }
      const plainEdits: AiEdit[] = fresh
        .map((edit) => {
          const plain: AiEdit = { blockId: edit.blockId };
          const text = proposalEditText(edit);
          if (text !== undefined && text !== edit.beforeText) {
            plain.text = text;
          }
          if (edit.style !== undefined && edit.accepted) {
            plain.style = edit.style;
          }
          return plain;
        })
        .filter(
          (edit) =>
            edit.text !== undefined ||
            (edit.style !== undefined &&
              Object.keys(edit.style).length > 0),
        );
      const message =
        stale > 0
          ? `${proposal.message.replace(/[.\\s]+$/, "")} · ${stale} ${stale === 1 ? "change was" : "changes were"} skipped because that block changed after the proposal was made.`
          : proposal.message;
      const applied = await applyAiEdits(
        plainEdits,
        {
          instruction: proposal.instruction,
          message,
          engineLabel: proposal.engineLabel,
          fallbackReason: proposal.fallbackReason,
        },
        activeProjectId,
      );
      if (applied && projectIdRef.current === activeProjectId) {
        setAiProposal(null);
      }
    } finally {
      setAiBusy(false);
    }
  };

  const rejectAiProposal = () => {
    if (aiBusy) return;
    const engineLabel = aiProposal?.engineLabel;
    setAiProposal(null);
    setAiMessage({
      role: "assistant",
      text: "Proposal discarded — nothing was changed.",
      engine: engineLabel,
      count: 0,
      at: stampNow(),
    });
  };

  /** Tick or untick one changed run inside a block's proposed text. */
  const toggleAiProposalHunk = (
    blockId: string,
    segmentIndex: number,
    accepted: boolean,
  ) => {
    setAiProposal((previous) =>
      previous === null
        ? previous
        : {
            ...previous,
            edits: previous.edits.map((edit) =>
              edit.blockId !== blockId || !edit.segments
                ? edit
                : {
                    ...edit,
                    segments: edit.segments.map((segment, index) =>
                      index === segmentIndex && segment.kind === "change"
                        ? { ...segment, accepted }
                        : segment,
                    ),
                  },
            ),
          },
    );
  };

  const toggleAiProposalEdit = (blockId: string, accepted: boolean) => {
    setAiProposal((previous) =>
      previous === null
        ? previous
        : {
            ...previous,
            edits: previous.edits.map((edit) =>
              edit.blockId === blockId ? { ...edit, accepted } : edit,
            ),
          },
    );
  };

  const runAi = async (
    instructionOverride?: string,
    scopeOverride?: AiScope,
    idsOverride?: string[],
  ): Promise<{ failed: boolean; text: string } | undefined> => {
    if (!projectId || aiBusy) return;
    const activeProjectId = projectIdRef.current;
    if (!activeProjectId) return;

    const instruction = (instructionOverride ?? aiInstruction).trim();
    const scope = scopeOverride ?? aiScope;
    const targetIds =
      scope === "selection"
        ? (idsOverride ?? (selectedBlock ? [selectedBlock.id] : []))
        : [];

    if (!instruction) {
      setAiMessage({
        role: "error",
        text: "Tell DocUnfold what to change first — a phrase, a sentence, or a full instruction.",
        at: stampNow(),
      });
      return;
    }
    if (scope === "selection" && targetIds.length === 0) {
      setAiMessage({
        role: "error",
        text: "Select a piece of text on the page first, or switch the scope to the whole document.",
        at: stampNow(),
      });
      return;
    }

    setAiBusy(true);
    setAiMessage(null);
    setAiProposal(null);

    try {
      const payload = {
        instruction,
        scope,
        selectedIds: targetIds,
        pages: pagesRef.current.map((page, index) => {
          // Saved documents opened before signature areas were flagged get
          // the same reading here, so the signature is reachable either way.
          const signatureIds = signatureBlockIds(page);
          return {
            pageIndex: index,
            blocks: page.blocks.map((block) => ({
              id: block.id,
              text: block.text,
              fontSize: block.fontSize,
              fontFamily: block.fontFamily,
              fontName: block.fontName,
              font: resolveFont(block, block.text, fonts).label,
              bold: block.bold,
              italic: block.italic,
              color: block.color,
              align: block.align,
              signature:
                block.signature || signatureIds.has(block.id) ? true : undefined,
            })),
          };
        }),
      };

      const response = await apiJson<AskResponse>("/api/ai/ask", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      // If the person switched documents while the AI was drafting, do not
      // apply the edits to whatever happens to be open now.
      if (projectIdRef.current !== activeProjectId) return;

      const existingIds = new Set(
        pagesRef.current.flatMap((page) => page.blocks.map((block) => block.id)),
      );
      const usableEdits = response.edits.filter(
        (edit) =>
          existingIds.has(edit.blockId) &&
          ((typeof edit.text === "string" && edit.text !== undefined) ||
            (edit.style !== undefined &&
              Object.keys(edit.style).length > 0)),
      );

      if (usableEdits.length > 0) {
        // Preview first: stage the edits for review instead of applying
        // them. Each carries the text it would replace, so the person can
        // tick the changes they want and accept or discard the rest.
        const origins = new Map<string, { text: string; pageIndex: number }>();
        pagesRef.current.forEach((page, pageIndex) => {
          for (const block of page.blocks) {
            origins.set(block.id, { text: block.text, pageIndex });
          }
        });
        const proposalEdits = usableEdits.map((edit) => {
          const origin = origins.get(edit.blockId);
          const beforeText = origin?.text ?? "";
          return {
            ...edit,
            beforeText,
            pageIndex: origin?.pageIndex ?? 0,
            accepted: true,
            segments:
              typeof edit.text === "string"
                ? buildSegments(beforeText, edit.text)
                : undefined,
          };
        });
        setAiProposal({
          instruction,
          message: response.message,
          engineLabel: response.engineLabel,
          fallbackReason: response.fallbackReason,
          edits: proposalEdits,
          at: stampNow(),
        });
        return {
          failed: false,
          text: `DocUnfold AI proposed ${proposalEdits.length} ${proposalEdits.length === 1 ? "change" : "changes"} — review them in the AI panel to apply.`,
        };
      } else {
        setAiMessage({
          role: "assistant",
          text: response.message,
          engine: response.engineLabel,
          count: 0,
          note: response.fallbackReason ?? null,
          at: stampNow(),
        });
        return { failed: false, text: response.message };
      }
    } catch (error) {
      if (projectIdRef.current === activeProjectId) {
        setAiMessage({
          role: "error",
          text: getErrorMessage(error),
          at: stampNow(),
        });
        return { failed: true, text: getErrorMessage(error) };
      }
    } finally {
      setAiBusy(false);
    }
  };

  const snapshotNow = async () => {
    if (!projectId || snapshotBusy) return;
    setSnapshotBusy(true);
    const ok = await createRevision("Manual snapshot");
    setSnapshotBusy(false);
    if (ok) showNotice("success", "Snapshot saved to version history.");
  };

  const restoreRevision = async (revisionId: string) => {
    if (!projectId || snapshotBusy || restoringRevisionId !== null) return;
    setRestoringRevisionId(revisionId);
    endTransaction();
    const activeProjectId = projectId;
    try {
      const data = await apiJson<{ revision: RevisionDetail }>(
        `/api/projects/${activeProjectId}/revisions/${revisionId}`,
      );
      const restoredPages = data.revision.pages;
      if (!restoredPages || restoredPages.length === 0) {
        throw new Error("That version doesn’t contain any pages.");
      }

      applyPages(() => restoredPages);
      pagesRef.current = restoredPages;
      setActivePageId(restoredPages[0].id);
      setSelectedBlockId(null);
      setAddTextMode(false);
      setZoom(1);
      setAiMessage(null);
      setAiProposal(null);
      setDocNotice(null);

      await createRevision(
        `Restored · ${data.revision.label}`,
        activeProjectId,
      );
      showNotice("success", `Restored “${data.revision.label}”.`);
    } catch (error) {
      showNotice("error", getErrorMessage(error));
    } finally {
      setRestoringRevisionId(null);
    }
  };

  const deleteProject = async (targetId: string) => {
    const target = projects.find((project) => project.id === targetId);
    const confirmed = window.confirm(
      `Delete “${target?.title ?? "this document"}” and its version history? This can’t be undone.`,
    );
    if (!confirmed) return;

    try {
      await apiJson<{ ok: boolean }>(`/api/projects/${targetId}`, {
        method: "DELETE",
      });
      const remaining = projects.filter((project) => project.id !== targetId);
      setProjects(remaining);

      if (projectIdRef.current === targetId) {
        if (remaining.length > 0) {
          await openProject(remaining[0].id);
        } else {
          clearEditor();
        }
      }
      showNotice("success", "Document deleted from your workspace.");
    } catch (error) {
      showNotice("error", getErrorMessage(error));
    }
  };

  const simplifiedNote = (count: number) =>
    `${plural(count, "character")} in edited text had no match in its fonts and ${count === 1 ? "was" : "were"} simplified or shown as “?”.`;

  const makeFile = (format: ExportFormat) =>
    exportDocument({
      pages: pagesRef.current,
      images: pageImages,
      title: (titleDraft.trim() || currentProject?.title || "docunfold-document").trim(),
      format,
      selectableText: true,
      source: sourceRef.current,
      sourceType,
      fonts,
    });

  /** A picture is shared as the picture it was; anything else as a PDF. */
  const prepareShare = async (): Promise<ToShare> => {
    const { simplified, file, pages } = await makeFile(PICTURE_OPTIONS[sourceType]?.format ?? "pdf");
    return { files: pages ?? [file], note: simplified > 0 ? simplifiedNote(simplified) : undefined };
  };

  const handleExport = async (format: ExportFormat) => {
    setExportOpen(false);
    if (!projectId || exportBusy) return;
    setExportBusy(format);
    try {
      const names: Record<ExportFormat, string> = {
        pdf: "PDF",
        jpg: "JPEG",
        png: "PNG",
        docx: "Word",
        md: "Markdown",
        txt: "text",
      };
      const { simplified, file } = await makeFile(format);
      downloadFile(file);
      if (simplified > 0) {
        showNotice("info", `Your ${names[format]} file is ready. ${simplifiedNote(simplified)}`, file);
      } else {
        showNotice("success", `Your ${names[format]} file is ready.`, file);
      }
    } catch (error) {
      showNotice("error", getErrorMessage(error));
    } finally {
      setExportBusy(null);
    }
  };

  // Effects ----------------------------------------------------------------
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      // The share dialog has the keyboard while it's open.
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
        setAddTextMode(false);
        setExportOpen(false);
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || isTypingTarget(event.target)) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (key === "y") {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [undo, redo]);

  // Arrow keys nudge the selected block a point at a time (ten with Shift), as dragging it does.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!selectedBlockId || !activePageId || isTypingTarget(event.target)) return;
      const step = event.shiftKey ? 10 : 1;
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      const move = moves[event.key];
      if (!move) return;
      event.preventDefault();
      moveBlock(selectedBlockId, move[0], move[1]);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  useEffect(() => {
    // Keep selection pointers valid when a page or block disappears. Defer to a
    // frame so the effect never triggers a synchronous re-render cascade.
    if (
      !(
        (selectedBlockId &&
          !pages.some((page) =>
            page.blocks.some((block) => block.id === selectedBlockId),
          )) ||
        (pages.length > 0 &&
          (!activePageId || !pages.some((page) => page.id === activePageId)))
      )
    ) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      if (
        selectedBlockId &&
        !pagesRef.current.some((page) =>
          page.blocks.some((block) => block.id === selectedBlockId),
        )
      ) {
        setSelectedBlockId(null);
      }
      if (
        pagesRef.current.length > 0 &&
        (!activePageId ||
          !pagesRef.current.some((page) => page.id === activePageId))
      ) {
        setActivePageId(pagesRef.current[0].id);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pages, selectedBlockId, activePageId]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const measure = () => {
      const styles = window.getComputedStyle(node);
      const left = Number.parseFloat(styles.paddingLeft || "0");
      const right = Number.parseFloat(styles.paddingRight || "0");
      setAvailWidth(Math.max(160, node.clientWidth - left - right));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasDocument]);

  useEffect(() => {
    if (!projectId) return;
    if (suppressSaveRef.current) {
      suppressSaveRef.current = false;
      return;
    }

    setSaveState("saving");
    const timer = window.setTimeout(async () => {
      try {
        const data = await apiJson<{ project: ProjectSummary }>(
          `/api/projects/${projectId}`,
          {
            method: "PATCH",
            body: JSON.stringify({ pages: pagesRef.current }),
          },
        );
        setSaveState("saved");
        setProjects((previous) =>
          previous.map((project) =>
            project.id === projectId
              ? {
                  ...project,
                  pageCount: data.project.pageCount,
                  updatedAt: data.project.updatedAt,
                }
              : project,
          ),
        );
      } catch {
        setSaveState("error");
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [pages, projectId]);

  useEffect(() => {
    if (!queuedEdit || queuedEdit.projectId !== projectId) return;
    const timer = window.setTimeout(() => {
      const { instruction } = queuedEdit;
      setQueuedEdit(null);
      setAiInstruction(instruction);
      // Said on the page too: on a phone the AI panel is below the fold.
      showNotice("info", `DocUnfold AI is working on “${instruction}”…`);
      void runAi(instruction, "document").then((reply) => {
        if (reply) showNotice(reply.failed ? "error" : "info", reply.text);
      });
    }, 0);
    return () => window.clearTimeout(timer);
    // Runs once, when the queued document is the one on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedEdit, projectId]);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      try {
        const [status, list] = await Promise.all([
          apiJson<AiStatus>("/api/ai/status").catch(() => null),
          apiJson<{ projects: ProjectSummary[] }>("/api/projects"),
          restoreFonts(), // saved text may be set in them
        ]);
        if (cancelled) return;
        setAiStatus(status ?? FALLBACK_AI_STATUS);
        setProjects(list.projects);
        setInBrowser(savesInBrowser());

        // Work sent from another page takes priority over reopening.
        const handoff = takeHandoff();
        if (handoff?.file) {
          setLoadingWorkspace(false);
          const opened = await handleFile(handoff.file);
          if (opened && handoff?.instruction) {
            setQueuedEdit({ projectId: opened, instruction: handoff.instruction });
          }
          return;
        }

        if (list.projects.length > 0) {
          await openProject(list.projects[0].id);
          return;
        }
        setLoadingWorkspace(false);
      } catch (error) {
        if (!cancelled) {
          takeHandoff(); // Don't let it resurface on a later visit.
          showNotice("error", getErrorMessage(error));
          setLoadingWorkspace(false);
        }
      }
    };
    void boot();
    return () => {
      cancelled = true;
    };
    // The boot routine only uses refs, stable setters and helpers that do not
    // read changing state, so it runs once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => registerLibraryFaces(), []);

  useEffect(() => {
    if (userFontsVersion === 0) return;
    let stale = false;
    void restandFonts(fonts).then((next) => {
      if (next && !stale) setFonts(next);
    });
    return () => {
      stale = true;
    };
  }, [userFontsVersion, fonts]);

  useEffect(
    () => () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    },
    [],
  );

  // Page shell -------------------------------------------------------------
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <header className="sticky top-0 z-40 flex h-16 shrink-0 items-center gap-2 border-b border-white/10 bg-night-2/95 px-3 text-paper backdrop-blur sm:gap-3 sm:px-5">
        {hasDocument ? (
          <button
            type="button"
            onClick={() => setMobileFilesOpen(true)}
            aria-label="Open files and pages"
            className="inline-flex h-9 w-9 flex-none items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-paper transition-colors hover:border-white/40 lg:hidden"
          >
            <Icon name="files.webp" size={22} />
          </button>
        ) : null}

        <Brand compact responsive light className="shrink-0" />

        {currentProject ? (
          <>
            <span
              aria-hidden="true"
              className="hidden h-6 w-px bg-white/10 md:block"
            />
            <input
              aria-label="Document title"
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={() => void commitTitle()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                } else if (event.key === "Escape") {
                  setTitleDraft(currentProject.title);
                  event.currentTarget.blur();
                }
              }}
              maxLength={160}
              spellCheck={false}
              className="hidden max-w-[360px] min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1.5 font-serif text-[19px] font-semibold tracking-[-0.015em] text-paper outline-none transition-colors hover:border-white/15 focus:border-white/25 focus:bg-white/[0.06] md:block"
            />
          </>
        ) : null}

        {hasDocument ? (
          <nav aria-label="Workspace modes" className="ml-2 hidden items-center gap-1 lg:flex">
            <span
              aria-current="page"
              className="inline-flex h-8 items-center rounded-full border border-white/15 bg-white/[0.08] px-3 text-xs font-semibold text-paper"
            >
              Edit
            </span>
            <Link
              href="/tools"
              className="inline-flex h-8 items-center rounded-full border border-transparent px-3 text-xs font-medium text-paper/60 transition-colors hover:border-white/15 hover:text-paper"
            >
              All tools
            </Link>
          </nav>
        ) : null}

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          {hasDocument ? (
            <>
              <span
                role="status"
                aria-live="polite"
                className="mr-1 hidden items-center gap-1.5 text-[11px] text-paper/60 md:inline-flex"
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    saveState === "saved"
                      ? "bg-emerald-400"
                      : saveState === "saving"
                        ? "animate-pulse bg-butter"
                        : "bg-flame-2",
                  )}
                />
                {saveState === "saved"
                  ? "Saved"
                  : saveState === "saving"
                    ? "Saving…"
                    : "Save failed"}
              </span>

              <IconButton tone="dark"
                label="Undo"
                title="Undo (Ctrl/⌘ + Z)"
                onClick={undo}
                disabled={!canUndo || isBusy || aiBusy}
              >
                <Icon name="undo.webp" size={20} />
              </IconButton>
              <IconButton tone="dark"
                label="Redo"
                title="Redo (Ctrl/⌘ + Shift + Z)"
                onClick={redo}
                disabled={!canRedo || isBusy || aiBusy}
              >
                <Icon name="redo.webp" size={20} />
              </IconButton>

              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  setSharing(true);
                }}
                disabled={exportBusy !== null}
                aria-label="Share"
                title="Share"
                className="inline-flex h-9 min-w-9 flex-none items-center justify-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] text-paper transition-colors hover:border-white/40 hover:bg-white/[0.1] disabled:cursor-not-allowed disabled:opacity-55 sm:px-4 sm:text-[13px] sm:font-semibold"
              >
                <Icon name="share.webp" size={20} />
                <span className="hidden sm:inline">Share</span>
              </button>

              <div className="relative">
                {exportOpen ? (
                  <button
                    type="button"
                    aria-label="Close download menu"
                    onClick={() => setExportOpen(false)}
                    className="fixed inset-0 z-40 cursor-default"
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => setExportOpen((value) => !value)}
                  aria-expanded={exportOpen}
                  aria-haspopup="menu"
                  disabled={exportBusy !== null}
                  className="relative z-50 inline-flex h-9 items-center gap-1.5 rounded-full bg-flame px-3.5 text-xs font-semibold text-white transition-colors hover:bg-butter hover:text-ink disabled:cursor-not-allowed disabled:opacity-55 sm:px-4 sm:text-[13px]"
                >
                  {exportBusy ? (
                    <span className="spinner" aria-hidden="true" />
                  ) : (
                    <Icon name="download.webp" size={20} />
                  )}
                  {/* On the narrowest phones the icon stands alone, to leave room for Share. */}
                  <span className="max-[359px]:sr-only">{exportBusy ? "Preparing…" : "Download"}</span>
                  <span className="flex max-[374px]:hidden">
                    <Icon name="dropdown.webp" size={16} />
                  </span>
                </button>

                {exportOpen ? (
                  <div
                    role="menu"
                    aria-label="Download as"
                    className="absolute right-0 top-full z-50 mt-2 w-[292px] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-ink/10 bg-paper-3 p-2 shadow-2xl"
                  >
                    <p className="px-2 pb-1.5 pt-1 font-mono text-[9.5px] uppercase tracking-[0.18em] text-soft">
                      Take it with you
                    </p>
                    {[PICTURE_OPTIONS[sourceType], ...EXPORT_OPTIONS].map((option) => option && (
                      <button
                        key={option.format}
                        type="button"
                        role="menuitem"
                        onClick={() => void handleExport(option.format)}
                        className="flex w-full items-start gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-paper-2/80"
                      >
                        <Icon name={option.icon} size={34} className="mt-0.5" />
                        <span className="min-w-0">
                          <span className="block text-[13px] font-semibold text-ink">
                            {option.label}
                          </span>
                          <span className="mt-0.5 block text-[11.5px] leading-5 text-soft">
                            {option.hint}
                          </span>
                        </span>
                      </button>
                    ))}
                    <p className="mt-1 border-t border-ink/10 px-2 pb-1 pt-2 text-[10.5px] leading-5 text-soft">
                      PDF copies untouched pages as they are. Edited pages keep
                      their picture, with new text set in the matching font.
                      Word, Markdown, and text reflow your edits.
                    </p>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </header>

      {loadingWorkspace && !hasDocument ? (
        <div className="flex flex-1 items-center justify-center px-5 py-24">
          <div className="text-center">
            <span
              className="spinner spinner-lg mx-auto block text-flame"
              aria-hidden="true"
            />
            <p className="mt-4 font-serif text-2xl">Opening your workspace…</p>
            <p className="mt-1 text-sm text-soft">
              Finding your most recent document.
            </p>
          </div>
        </div>
      ) : hasDocument && activePage ? (
        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:h-[calc(100dvh-4rem)] lg:grid-cols-[264px_minmax(0,1fr)_376px] lg:overflow-hidden">
          <aside className="hidden min-h-0 border-r border-white/10 bg-night-2 text-paper lg:block">
            <ProjectSidebar
              inBrowser={inBrowser}
              projects={projects}
              currentProjectId={projectId}
              pages={pages}
              activePageId={activePageId}
              pageImages={pageImages}
              onSelectProject={(id) => void openProject(id)}
              onDeleteProject={(id) => void deleteProject(id)}
              onNewFile={() => {
                setMobileFilesOpen(false);
                fileInputRef.current?.click();
              }}
              onSelectPage={selectPage}
              onAddFont={() => chooseFontFiles()}
              onRemoveFont={(id, name) => void deleteFont(id, name)}
              disabled={isBusy}
            />
          </aside>

          <main className="flex min-h-[70dvh] min-w-0 flex-col lg:min-h-0 lg:overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-white/10 bg-night-2 px-3 py-2 text-paper sm:px-4">
              <div className="mr-1 flex items-center gap-1.5">
                <IconButton tone="dark"
                  label="Previous page"
                  onClick={() => stepPage(-1)}
                  disabled={activePageIndex <= 0}
                >
                  <Icon name="prev.webp" size={20} />
                </IconButton>
                <span className="min-w-[86px] text-center font-mono text-[10.5px] uppercase tracking-[0.14em] text-paper/50">
                  Page {activePageIndex + 1} / {pages.length}
                </span>
                <IconButton tone="dark"
                  label="Next page"
                  onClick={() => stepPage(1)}
                  disabled={activePageIndex >= pages.length - 1}
                >
                  <Icon name="next.webp" size={20} />
                </IconButton>
              </div>

              <span
                aria-hidden="true"
                className="hidden h-6 w-px bg-white/10 sm:block"
              />

              <div className="flex items-center gap-1.5">
                <IconButton tone="dark"
                  label="Zoom out"
                  onClick={() => setZoom((value) => clamp(value - 0.1, 0.5, 2))}
                  disabled={zoom <= 0.5}
                >
                  <Icon name="zoom-out.webp" size={22} />
                </IconButton>
                <span className="w-11 text-center font-mono text-[10.5px] text-paper/50">
                  {Math.round(zoom * 100)}%
                </span>
                <IconButton tone="dark"
                  label="Zoom in"
                  onClick={() => setZoom((value) => clamp(value + 0.1, 0.5, 2))}
                  disabled={zoom >= 2}
                >
                  <Icon name="zoom-in.webp" size={22} />
                </IconButton>
                <IconButton tone="dark"
                  label="Fit page to width"
                  onClick={() => setZoom(1)}
                  disabled={zoom === 1}
                >
                  <Icon name="fit.webp" size={20} />
                </IconButton>
              </div>

              <span
                aria-hidden="true"
                className="hidden h-6 w-px bg-white/10 sm:block"
              />

              <div className="ml-auto flex flex-wrap items-center gap-1.5 sm:hidden">
                <IconButton tone="dark"
                  label={
                    addTextMode ? "Cancel adding text" : "Add a text block"
                  }
                  title={
                    addTextMode
                      ? "Cancel adding text (Esc)"
                      : "Add a text block, then click on the page"
                  }
                  active={addTextMode}
                  onClick={() => setAddTextMode((value) => !value)}
                  disabled={aiBusy}
                >
                  <Icon name="text.webp" size={20} />
                </IconButton>
                <IconButton tone="dark"
                  label="Add a blank page"
                  onClick={addBlankPage}
                  disabled={aiBusy}
                >
                  <Icon name="page-add.webp" size={22} />
                </IconButton>
                <IconButton tone="dark"
                  label="Duplicate this page"
                  onClick={duplicatePage}
                  disabled={aiBusy}
                >
                  <Icon name="duplicate.webp" size={22} />
                </IconButton>
                <IconButton tone="dark"
                  label="Move this page earlier"
                  onClick={() => movePage(-1)}
                  disabled={activePageIndex <= 0 || aiBusy}
                >
                  <Icon name="up.webp" size={20} />
                </IconButton>
                <IconButton tone="dark"
                  label="Move this page later"
                  onClick={() => movePage(1)}
                  disabled={activePageIndex >= pages.length - 1 || aiBusy}
                >
                  <Icon name="down.webp" size={20} />
                </IconButton>
                <IconButton tone="dark"
                  label="Delete this page"
                  onClick={deletePage}
                  disabled={pages.length <= 1 || aiBusy}
                  className="hover:border-flame/40 hover:text-flame"
                >
                  <Icon name="trash.webp" size={20} />
                </IconButton>
              </div>
            </div>

            {docNotice ? (
              <div className="flex shrink-0 items-start gap-2 border-b border-butter/25 bg-butter/[0.12] px-4 py-2 text-[12px] leading-5 text-[#f5df9e]">
                <Icon name="warning.webp" size={16} className="mt-0.5" />
                <p className="flex-1">{docNotice}</p>
                <button
                  type="button"
                  onClick={() => setDocNotice(null)}
                  aria-label="Dismiss notice"
                  className="mt-0.5 text-paper/50 transition-colors hover:text-paper"
                >
                  <Icon name="close.webp" size={14} />
                </button>
              </div>
            ) : null}

            {addTextMode ? (
              <div className="flex shrink-0 items-center gap-2 border-b border-flame/30 bg-flame/[0.14] px-4 py-2 text-[12px] leading-5 text-paper">
                <Icon name="text.webp" size={18} />
                Click anywhere on the page to place a new text block. Press Esc
                to cancel.
              </div>
            ) : null}

            <div className="relative flex min-h-0 flex-1">
            <div
              ref={scrollRef}
              className="dot-grid-dark thin-scrollbar min-h-0 flex-1 overflow-auto bg-night-3 p-4 sm:p-8"
            >
              <div className="mx-auto flex flex-col items-center">
                <div
                  className="document-shadow overflow-hidden"
                  style={{ width: activePage.width * displayScale }}
                >
                  <PageCanvas
                    page={activePage}
                    fonts={fonts}
                    pdfSource={sourceType === "application/pdf" ? (pdfSource ?? undefined) : undefined}
                    bitmap={sourceType === "application/pdf" ? undefined : (pictureSource ?? undefined)}
                    sourceType={sourceType}
                    source={pictureFile}
                    imageUrl={
                      activePage.sourcePageIndex !== null
                        ? pageImages[activePage.sourcePageIndex]
                        : undefined
                    }
                    scale={displayScale}
                    selectedBlockId={selectedBlockId}
                    addTextMode={addTextMode}
                    onSelectBlock={(blockId) => {
                      setSelectedBlockId(blockId);
                      if (blockId) setAddTextMode(false);
                    }}
                    onPlaceText={addTextAt}
                    onMoveBlock={moveBlock}
                    onCorrectStyle={correctBlockStyle}
                    onUpdateText={updateBlockText}
                    onBeginTextEdit={beginTransaction}
                    onEndTextEdit={endTransaction}
                    onComposed={setComposed}
                    onFitted={reportFitted}
                    onDisplayed={reportDisplayed}
                  />
                </div>
                <p className="mt-4 max-w-md text-center text-[11px] leading-5 text-paper/45">
                  Double-click text on the page to edit it right there;
                  click once to select and drag to move. Only changed blocks
                  are repainted; everything else stays as it was.
                </p>
              </div>
            </div>

            <div
              role="toolbar"
              aria-label="Page tools"
              className="absolute left-3 top-1/2 z-20 hidden -translate-y-1/2 flex-col gap-1 rounded-2xl border border-white/12 bg-night-2/90 p-1.5 shadow-2xl backdrop-blur sm:flex"
            >
              <StripButton label="Select and move text" active={!addTextMode} onClick={() => setAddTextMode(false)}>
                <Icon name="cursor.webp" size={19} />
              </StripButton>
              <StripButton
                label={addTextMode ? "Cancel adding text" : "Add a text block"}
                title={addTextMode ? "Cancel adding text (Esc)" : "Add a text block, then click on the page"}
                active={addTextMode}
                disabled={aiBusy}
                onClick={() => setAddTextMode((value) => !value)}
              >
                <Icon name="text.webp" size={19} />
              </StripButton>
              <span aria-hidden="true" className="mx-1.5 my-0.5 h-px bg-white/10" />
              <StripButton label="Add a blank page" disabled={aiBusy} onClick={addBlankPage}>
                <Icon name="page-add.webp" size={20} />
              </StripButton>
              <StripButton label="Duplicate this page" disabled={aiBusy} onClick={duplicatePage}>
                <Icon name="duplicate.webp" size={20} />
              </StripButton>
              <StripButton label="Move this page earlier" disabled={activePageIndex <= 0 || aiBusy} onClick={() => movePage(-1)}>
                <Icon name="up.webp" size={19} />
              </StripButton>
              <StripButton label="Move this page later" disabled={activePageIndex >= pages.length - 1 || aiBusy} onClick={() => movePage(1)}>
                <Icon name="down.webp" size={19} />
              </StripButton>
              <span aria-hidden="true" className="mx-1.5 my-0.5 h-px bg-white/10" />
              <StripButton label="Delete this page" danger disabled={pages.length <= 1 || aiBusy} onClick={deletePage}>
                <Icon name="trash.webp" size={19} />
              </StripButton>
            </div>
            </div>
          </main>

          <Inspector
            projectId={projectId}
            selectedBlock={shownAs(selectedBlock)}
            fonts={fonts}
            drawnLetters={selectedBlock?.edited ? composed?.get(selectedBlock.id)?.drawn : undefined}
            matchedFont={selectedBlock?.edited ? composed?.get(selectedBlock.id)?.matched : undefined}
            drawnSize={selectedBlock ? drawnSizeOf(selectedBlock, composed?.get(selectedBlock.id)?.fontSize) : undefined}
            fittedFrom={selectedBlock ? fittedFromOf(selectedBlock) : undefined}
            aiStatus={aiStatus}
            aiBusy={aiBusy}
            aiMessage={aiMessage}
            aiScope={aiScope}
            aiInstruction={aiInstruction}
            aiProposal={aiProposal}
            onToggleProposalEdit={toggleAiProposalEdit}
            onToggleProposalHunk={toggleAiProposalHunk}
            onAcceptProposal={() => void acceptAiProposal()}
            onRejectProposal={rejectAiProposal}
            onAiScopeChange={setAiScope}
            onAiInstructionChange={setAiInstruction}
            onAsk={() => void runAi()}
            onQuickAi={(instruction) =>
              void runAi(
                instruction,
                "selection",
                selectedBlock ? [selectedBlock.id] : [],
              )
            }
            onUpdateText={updateSelectedText}
            onUpdateStyle={updateSelectedStyle}
            onAddFont={() => chooseFontFiles(true)}
            onBeginTextEdit={beginTransaction}
            onEndTextEdit={endTransaction}
            onResetBlock={resetSelectedBlock}
            onDeleteBlock={deleteSelectedBlock}
            revisions={revisions}
            snapshotBusy={snapshotBusy}
            restoringRevisionId={restoringRevisionId}
            onSnapshot={() => void snapshotNow()}
            onRestoreRevision={(revisionId) => void restoreRevision(revisionId)}
          />
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center px-5 py-12 sm:py-16">
          <div className="w-full max-w-3xl text-center">
            <p className="inline-flex items-center gap-2 rounded-full border border-ink/15 bg-paper-3 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-soft">
              <span
                className="h-1.5 w-1.5 rounded-full bg-flame"
                aria-hidden="true"
              />
              Your workspace · no account
            </p>
            <h1 className="mt-6 font-serif text-[clamp(2.7rem,7vw,4.9rem)] leading-[0.93] tracking-[-0.04em] text-ink">
              Bring us your{" "}
              <span className="relative inline-block italic">
                <span
                  aria-hidden="true"
                  className="absolute inset-x-[-0.04em] bottom-[0.08em] -z-10 h-[0.3em] -rotate-1 bg-butter/85"
                />
                <span className="relative">flattest</span>
              </span>{" "}
              file.
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-[16px] leading-[1.75] text-soft sm:text-[17px]">
              Drop in a PDF, JPEG, or PNG and DocUnfold will turn its text into
              paragraphs you can edit on the page, in matching fonts.
            </p>

            <div
              onDragEnter={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={(event) => {
                if (
                  !event.currentTarget.contains(event.relatedTarget as Node | null)
                ) {
                  setDragActive(false);
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragActive(false);
                const files = [...(event.dataTransfer.files ?? [])];
                if (files.length === 0) showNotice("error", "That drop didn’t include a file.");
                else if (files.every((file) => isFontFile(file.name))) void addFontFiles(files);
                else void handleFile(files[0]);
              }}
              className={cn(
                "mx-auto mt-9 w-full max-w-2xl rounded-[28px] border-2 border-dashed p-6 text-center transition-colors sm:p-10",
                dragActive
                  ? "border-flame bg-flame/[0.06]"
                  : "border-ink/20 bg-paper-3/70",
              )}
            >
              <span
                className={cn(
                  "mx-auto flex h-14 w-14 items-center justify-center rounded-full border transition-colors",
                  dragActive
                    ? "border-flame bg-flame text-paper"
                    : "border-ink/10 bg-paper text-flame",
                )}
              >
                <Icon name="folder.webp" size={32} />
              </span>
              <p className="mt-4 font-serif text-2xl tracking-[-0.02em] text-ink">
                {dragActive ? "Drop it right here." : "Drop a PDF or image here."}
              </p>
              <p className="mx-auto mt-1.5 max-w-sm text-sm leading-6 text-soft">
                PDF, JPEG, or PNG up to 12 MB (PDFs up to 40 pages). Words in
                pictures and scans are read in your browser, English only.
              </p>
              <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-11 items-center justify-center rounded-full bg-ink px-5 text-sm font-semibold text-paper transition-colors hover:bg-flame"
                >
                  Choose a file
                </button>
              </div>
              <p className="mt-5 text-xs leading-5 text-soft">
                Have the font your file was made with?{" "}
                <button
                  type="button"
                  onClick={() => chooseFontFiles()}
                  className="font-medium text-ink underline underline-offset-2 hover:text-flame"
                >
                  Add it first
                </button>{" "}
                and DocUnfold can use the real letters.
              </p>
            </div>

            <div className="mx-auto mt-7 grid max-w-2xl gap-x-6 gap-y-2.5 text-left text-[13px] leading-6 text-soft sm:grid-cols-3">
              {[
                "Edit any paragraph in place",
                "Repaint only what changed",
                "Download as PDF, Word, Markdown, or text",
              ].map((item) => (
                <span key={item} className="flex items-start gap-2">
                  <Icon name="check.webp" size={16} className="mt-1" />
                  {item}
                </span>
              ))}
            </div>

            {projects.length > 0 ? (
              <div className="mx-auto mt-12 w-full max-w-2xl text-left">
                <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-soft">
                  Pick up where you left off
                </h2>
                <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                  {projects.slice(0, 4).map((project) => (
                    <li key={project.id}>
                      <button
                        type="button"
                        onClick={() => void openProject(project.id)}
                        className="flex w-full items-center gap-3 rounded-2xl border border-ink/10 bg-paper-3 px-3.5 py-3 text-left transition-colors hover:border-flame/45"
                      >
                        <Icon name={fileIcon(project.fileName)} size={36} />
                        <span className="min-w-0">
                          <span className="block truncate font-serif text-[16px] leading-5 text-ink">
                            {project.title}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-soft">
                            {project.pageCount}{" "}
                            {project.pageCount === 1 ? "page" : "pages"} ·{" "}
                            {timeAgo(project.updatedAt)}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <p className="mx-auto mt-10 max-w-lg text-xs leading-5 text-soft/80">
              {inBrowser
                ? "Your files are saved in this browser."
                : "Files stay in a private workspace keyed to this browser."}{" "}
              Nothing is public, and there is no account to verify.
            </p>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_FILES}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void handleFile(file);
        }}
      />
      <input
        ref={fontInputRef}
        type="file"
        accept={FONT_FILES}
        multiple
        className="hidden"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) void addFontFiles(files);
        }}
      />

      {mobileFilesOpen && hasDocument ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close files and pages"
            onClick={() => setMobileFilesOpen(false)}
            className="absolute inset-0 bg-ink/45"
          />
          <div className="absolute inset-y-0 left-0 w-[86%] max-w-sm border-r border-white/10 bg-night-2 text-paper shadow-2xl">
            <ProjectSidebar
              inBrowser={inBrowser}
              projects={projects}
              currentProjectId={projectId}
              pages={pages}
              activePageId={activePageId}
              pageImages={pageImages}
              onSelectProject={(id) => void openProject(id)}
              onDeleteProject={(id) => void deleteProject(id)}
              onNewFile={() => {
                setMobileFilesOpen(false);
                fileInputRef.current?.click();
              }}
              onSelectPage={selectPage}
              onAddFont={() => chooseFontFiles()}
              onRemoveFont={(id, name) => void deleteFont(id, name)}
              onClose={() => setMobileFilesOpen(false)}
              disabled={isBusy}
            />
          </div>
        </div>
      ) : null}

      {busy ? <BusyOverlay busy={busy} /> : null}
      {scanState ? <ScanSurface scan={scanState} /> : null}
      {sharing && hasDocument ? <ShareDialog prepare={prepareShare} onClose={() => setSharing(false)} /> : null}
      {notice ? (
        <Toast notice={notice} onDismiss={() => setNotice(null)} />
      ) : null}
    </div>
  );
}
