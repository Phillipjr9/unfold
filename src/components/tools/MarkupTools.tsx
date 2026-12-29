"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { bytesFile, markupPdf, pdfPageSizes, readFileBuffer, type MarkupColor, type MarkupSpec } from "@/lib/tools/helpers";
import { protectPdf, unprotectPdf } from "@/lib/tools/protect";
import { renderPdfPages } from "@/lib/pdf/import";
import { cn, fileStem } from "@/lib/format";
import type { NamedFile } from "@/lib/files";

/**
 * Markup, redaction and password protection — each tool carries its own pick
 * a PDF surface (like the form creator) and works page by page on the
 * rendered page. Markup is drawn into the PDF as vectors; redaction burns
 * black boxes into page pictures so the covered words are truly gone;
 * protection encrypts in the browser (see protect.ts).
 */

type Loaded = { file: File; buffer: ArrayBuffer; sizes: Array<{ width: number; height: number }> };

/** Loads a picked PDF's page sizes and renders the current page. */
function usePdfDoc(file: File | null, requestedPage: number) {
  const [doc, setDoc] = useState<Loaded | null>(null);
  const [imgState, setImgState] = useState<{ doc: Loaded; page: number; src: string } | null>(null);
  const [prevFile, setPrevFile] = useState<File | null>(file);
  if (prevFile !== file) {
    setPrevFile(file);
    setDoc(null);
  }
  useEffect(() => {
    if (!file) return;
    let live = true;
    void (async () => {
      try {
        const buffer = await readFileBuffer(file);
        const sizes = await pdfPageSizes(buffer);
        if (live && sizes.length > 0) setDoc({ file, buffer, sizes });
      } catch {
        // The panel's empty state explains; a broken picker simply stays empty.
      }
    })();
    return () => {
      live = false;
    };
  }, [file]);

  const page = doc ? Math.min(Math.max(0, requestedPage), doc.sizes.length - 1) : 0;

  useEffect(() => {
    if (!doc) return;
    let live = true;
    void (async () => {
      try {
        const { images } = await renderPdfPages(doc.buffer, [page]);
        if (live) setImgState({ doc, page, src: images[page] ?? "" });
      } catch {
        if (live) setImgState({ doc, page, src: "" });
      }
    })();
    return () => {
      live = false;
    };
  }, [doc, page]);

  const image = imgState && doc && imgState.doc === doc && imgState.page === page ? imgState.src : null;
  return { doc, page, image };
}

function FileDrop({ label, hint, icon = "folder.webp", onPick }: { label: string; hint: string; icon?: string; onPick: (file: File) => void }) {
  return (
    <label className="block rounded-xl border-2 border-dashed border-ink/20 bg-paper/60 p-4 text-center">
      <Icon name={icon} size={30} />
      <span className="mt-1 block text-sm font-medium text-ink">{label}</span>
      <span className="mt-0.5 block text-xs text-soft">{hint}</span>
      <input
        type="file"
        accept=".pdf"
        className="mt-2 block w-full text-xs text-soft"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          if (picked) onPick(picked);
        }}
      />
    </label>
  );
}

function PageNav({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const btn =
    "inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-full border border-ink/15 bg-white px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-flame/60 disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div className="flex items-center justify-between gap-2">
      <button type="button" className={btn} disabled={page <= 0} onClick={() => onPage(page - 1)}>
        <Icon name="prev.webp" size={15} /> Previous
      </button>
      <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-soft">
        Page {page + 1} of {total}
      </span>
      <button type="button" className={btn} disabled={page >= total - 1} onClick={() => onPage(page + 1)}>
        Next <Icon name="next.webp" size={15} />
      </button>
    </div>
  );
}

const box = "mt-4 rounded-2xl border border-ink/10 bg-paper/60 p-4 sm:p-5";
const errorBox = "rounded-xl border border-flame/30 bg-flame/[0.06] px-3 py-2 text-sm leading-6 text-ink";
const clampPct = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const COLORS: Array<{ label: string; hex: string; rgb: MarkupColor }> = [
  { label: "Flame", hex: "#c8471f", rgb: [0.784, 0.314, 0.122] },
  { label: "Ink", hex: "#16211c", rgb: [0.086, 0.129, 0.11] },
  { label: "Moss", hex: "#25402f", rgb: [0.145, 0.251, 0.184] },
  { label: "Blue", hex: "#2f6fed", rgb: [0.184, 0.435, 0.929] },
];

type Mode = "highlight" | "pen" | "arrow" | "rect" | "note";
const MODES: Array<{ id: Mode; label: string; icon: string }> = [
  { id: "highlight", label: "Highlight", icon: "droplet.webp" },
  { id: "pen", label: "Pen", icon: "pencil.webp" },
  { id: "arrow", label: "Arrow", icon: "arrow-right.webp" },
  { id: "rect", label: "Box", icon: "ruler.webp" },
  { id: "note", label: "Note", icon: "memo.webp" },
];

type DraftMark =
  | { id: string; kind: "highlight" | "rect"; page: number; left: number; top: number; width: number; height: number; colorIdx: number }
  | { id: string; kind: "pen"; page: number; points: Array<{ x: number; y: number }>; colorIdx: number }
  | { id: string; kind: "arrow"; page: number; x1: number; y1: number; x2: number; y2: number; colorIdx: number }
  | { id: string; kind: "note"; page: number; left: number; top: number; text: string; colorIdx: number };

const markLabel = (mark: DraftMark): string => {
  switch (mark.kind) {
    case "highlight": return "Highlight";
    case "rect": return "Box";
    case "pen": return "Pen stroke";
    case "arrow": return "Arrow";
    case "note": return `Note — “${mark.text.slice(0, 28)}${mark.text.length > 28 ? "…" : ""}”`;
  }
};

export function MarkupPanel({ onExported }: { onExported: (file: NamedFile, message: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [requestedPage, setRequestedPage] = useState(0);
  const { doc, page, image } = usePdfDoc(file, requestedPage);
  const [mode, setMode] = useState<Mode>("highlight");
  const [colorIdx, setColorIdx] = useState(0);
  const [marks, setMarks] = useState<DraftMark[]>([]);
  const [draft, setDraft] = useState<DraftMark | null>(null);
  const [pendingNote, setPendingNote] = useState<{ x: number; y: number } | null>(null);
  const [noteText, setNoteText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const counterRef = useRef(0);

  const pctAt = (clientX: number, clientY: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { x: ((clientX - rect.left) / rect.width) * 100, y: ((clientY - rect.top) / rect.height) * 100 };
  };

  const nextId = () => {
    counterRef.current += 1;
    return `m${counterRef.current}`;
  };

  const onDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const at = pctAt(event.clientX, event.clientY);
    if (!at) return;
    if (mode === "note") {
      setPendingNote({ x: clampPct(at.x, 0, 64), y: clampPct(at.y, 0, 92) });
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setError(null);
    if (mode === "highlight" || mode === "rect") {
      setDraft({ id: nextId(), kind: mode, page, left: at.x, top: at.y, width: 0, height: 0, colorIdx });
    } else if (mode === "pen") {
      setDraft({ id: nextId(), kind: "pen", page, points: [at], colorIdx });
    } else {
      setDraft({ id: nextId(), kind: "arrow", page, x1: at.x, y1: at.y, x2: at.x, y2: at.y, colorIdx });
    }
  };

  const onMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draft) return;
    const at = pctAt(event.clientX, event.clientY);
    if (!at) return;
    if (draft.kind === "highlight" || draft.kind === "rect") {
      setDraft({
        ...draft,
        left: Math.min(draft.left, at.x),
        top: Math.min(draft.top, at.y),
        width: Math.abs(at.x - draft.left),
        height: Math.abs(at.y - draft.top),
      });
    } else if (draft.kind === "pen") {
      const last = draft.points[draft.points.length - 1];
      if (!last || Math.hypot(at.x - last.x, at.y - last.y) > 0.4) {
        setDraft({ ...draft, points: [...draft.points, at] });
      }
    } else if (draft.kind === "arrow") {
      setDraft({ ...draft, x2: at.x, y2: at.y });
    }
  };

  const onUp = () => {
    if (!draft) return;
    const finished = draft;
    setDraft(null);
    if (finished.kind === "highlight" || finished.kind === "rect") {
      if (finished.width < 1 || finished.height < 0.8) return;
    } else if (finished.kind === "pen") {
      if (finished.points.length < 2) return;
    } else if (finished.kind === "arrow") {
      if (Math.hypot(finished.x2 - finished.x1, finished.y2 - finished.y1) < 1.5) return;
    }
    setMarks((current) => [...current, finished]);
  };

  const saveNote = () => {
    if (!pendingNote || noteText.trim() === "") return;
    setMarks((current) => [
      ...current,
      { id: nextId(), kind: "note", page, left: pendingNote.x, top: pendingNote.y, text: noteText.trim(), colorIdx: 0 },
    ]);
    setPendingNote(null);
    setNoteText("");
  };

  const exportMarked = async () => {
    if (!doc || busy) return;
    if (marks.length === 0) {
      setError("Make at least one mark first — drag on the page, or place a note.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const specs: MarkupSpec[] = marks.map((mark) => {
        const size = doc.sizes[mark.page];
        if (mark.kind === "highlight" || mark.kind === "rect") {
          const base = {
            page: mark.page,
            x: (mark.left / 100) * size.width,
            y: size.height - ((mark.top + mark.height) / 100) * size.height,
            width: (mark.width / 100) * size.width,
            height: (mark.height / 100) * size.height,
          };
          return mark.kind === "highlight"
            ? { kind: "highlight" as const, ...base }
            : { kind: "rect" as const, ...base, color: COLORS[mark.colorIdx].rgb };
        }
        if (mark.kind === "pen") {
          return {
            kind: "pen" as const,
            page: mark.page,
            points: mark.points.map((p) => ({ x: (p.x / 100) * size.width, y: size.height - (p.y / 100) * size.height })),
            color: COLORS[mark.colorIdx].rgb,
          };
        }
        if (mark.kind === "arrow") {
          return {
            kind: "arrow" as const,
            page: mark.page,
            x1: (mark.x1 / 100) * size.width,
            y1: size.height - (mark.y1 / 100) * size.height,
            x2: (mark.x2 / 100) * size.width,
            y2: size.height - (mark.y2 / 100) * size.height,
            color: COLORS[mark.colorIdx].rgb,
          };
        }
        return {
          kind: "note" as const,
          page: mark.page,
          x: (mark.left / 100) * size.width,
          top: (mark.top / 100) * size.height,
          text: mark.kind === "note" ? mark.text : "",
        };
      });
      const bytes = await markupPdf(doc.buffer, specs);
      const made = bytesFile(bytes, `${fileStem(doc.file.name)}-marked.pdf`);
      onExported(made, `Marked PDF ready — ${marks.length} mark${marks.length === 1 ? "" : "s"} drawn on your pages; the original text underneath stays selectable.`);
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : "The marked PDF couldn’t be made. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const pageMarks = [...marks, ...(draft ? [draft] : [])].filter((mark) => mark.page === page);

  const renderSvgMarks = (list: DraftMark[]) => (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {list.map((mark) => {
        if (mark.kind === "pen") {
          return (
            <polyline
              key={mark.id}
              points={mark.points.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none"
              stroke={COLORS[mark.colorIdx].hex}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              opacity={0.9}
            />
          );
        }
        if (mark.kind === "arrow") {
          const hex = COLORS[mark.colorIdx].hex;
          const angle = Math.atan2(mark.y2 - mark.y1, mark.x2 - mark.x1);
          const head = 3;
          const h1 = `${mark.x2 + head * Math.cos(angle + Math.PI - 0.48)},${mark.y2 + head * Math.sin(angle + Math.PI - 0.48)}`;
          const h2 = `${mark.x2 + head * Math.cos(angle + Math.PI + 0.48)},${mark.y2 + head * Math.sin(angle + Math.PI + 0.48)}`;
          return (
            <g key={mark.id} stroke={hex} strokeWidth={2.5} strokeLinecap="round" vectorEffect="non-scaling-stroke" opacity={0.9}>
              <line x1={mark.x1} y1={mark.y1} x2={mark.x2} y2={mark.y2} />
              <polyline points={`${h1} ${mark.x2},${mark.y2} ${h2}`} fill="none" />
            </g>
          );
        }
        return null;
      })}
    </svg>
  );

  return (
    <div className={box}>
      <p className="text-sm font-medium text-ink">Mark up the pages themselves</p>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-soft">
        Highlight, draw, point with arrows, box things, or leave sticky notes — drawn onto your PDF as vectors, so
        the words underneath stay real words.
      </p>

      {!file ? (
        <div className="mt-3 max-w-xl">
          <FileDrop label="Choose a PDF to mark up" hint="PDF" onPick={(picked) => { setFile(picked); setMarks([]); setDraft(null); setPendingNote(null); setRequestedPage(0); setError(null); }} />
        </div>
      ) : (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-[1fr_300px]">
          <div>
            <PageNav page={page} total={doc?.sizes.length ?? 0} onPage={setRequestedPage} />
            <div ref={wrapRef} className="relative mt-3 w-full select-none overflow-hidden rounded-lg border border-ink/15 bg-white shadow-sm">
              {image && doc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image} alt="" className="block w-full" draggable={false} />
              ) : (
                <div style={{ aspectRatio: doc ? `${doc.sizes[page]?.width ?? 1}/${doc.sizes[page]?.height ?? 1.3}` : "1/1.3" }} className="flex items-center justify-center bg-paper-3 text-sm text-soft">
                  Loading page…
                </div>
              )}
              {pageMarks.map((mark) => {
                if (mark.kind === "highlight") {
                  return <div key={mark.id} className="pointer-events-none absolute border border-yellow-600/50 bg-yellow-300/45" style={{ left: `${mark.left}%`, top: `${mark.top}%`, width: `${mark.width}%`, height: `${mark.height}%` }} />;
                }
                if (mark.kind === "rect") {
                  return <div key={mark.id} className="pointer-events-none absolute border-2" style={{ left: `${mark.left}%`, top: `${mark.top}%`, width: `${mark.width}%`, height: `${mark.height}%`, borderColor: COLORS[mark.colorIdx].hex }} />;
                }
                if (mark.kind === "note") {
                  return (
                    <div key={mark.id} className="pointer-events-none absolute w-[34%] rounded-md border border-yellow-700/40 bg-[#fff7c2] p-1.5 text-left shadow-sm" style={{ left: `${mark.left}%`, top: `${mark.top}%` }}>
                      <span className="absolute -left-1 -top-1 h-2.5 w-2.5 rounded-full bg-flame" />
                      <span className="line-clamp-4 whitespace-pre-wrap text-[10px] leading-tight text-ink">{mark.text}</span>
                    </div>
                  );
                }
                return null;
              })}
              {renderSvgMarks(pageMarks)}
              {pendingNote && mode === "note" ? (
                <span className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-flame bg-white" style={{ left: `${pendingNote.x}%`, top: `${pendingNote.y}%` }} />
              ) : null}
              <div
                className="absolute inset-0 cursor-crosshair touch-none"
                role="presentation"
                aria-label={`Page ${page + 1}: drag to ${mode === "note" ? "place a note" : "draw a " + mode}`}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={() => setDraft(null)}
              />
            </div>
            <p className="mt-2 text-xs text-soft">
              {marks.filter((m) => m.page === page).length} mark{marks.filter((m) => m.page === page).length === 1 ? "" : "s"} on this page · {marks.length} in total
            </p>
          </div>

          <div className="space-y-4">
            <div className="rounded-xl border border-ink/10 bg-white p-3.5">
              <p className="text-sm font-semibold text-ink">Tool</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={mode === m.id}
                    onClick={() => { setMode(m.id); setDraft(null); if (m.id !== "note") setPendingNote(null); }}
                    className={cn(
                      "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                      mode === m.id ? "border-flame bg-flame text-white" : "border-ink/15 bg-white text-ink hover:border-flame/60 hover:text-flame",
                    )}
                  >
                    <Icon name={m.icon} size={15} />
                    {m.label}
                  </button>
                ))}
              </div>
              {mode === "pen" || mode === "arrow" || mode === "rect" ? (
                <div className="mt-3 flex items-center gap-2">
                  <span className="text-xs font-medium text-soft">Colour</span>
                  {COLORS.map((color, index) => (
                    <button
                      key={color.label}
                      type="button"
                      aria-label={color.label}
                      aria-pressed={colorIdx === index}
                      onClick={() => setColorIdx(index)}
                      style={{ backgroundColor: color.hex }}
                      className={cn("h-8 w-8 cursor-pointer rounded-full border-2 transition-transform hover:scale-105", colorIdx === index ? "border-ink" : "border-white shadow ring-1 ring-ink/15")}
                    />
                  ))}
                </div>
              ) : null}
              {mode === "note" ? (
                <div className="mt-3">
                  <p className="text-xs leading-5 text-soft">Click the page where the note belongs, write it here, then add it.</p>
                  <textarea
                    value={noteText}
                    onChange={(event) => setNoteText(event.target.value)}
                    rows={3}
                    placeholder="Your note…"
                    aria-label="Note text"
                    className="mt-1.5 w-full resize-y rounded-lg border border-ink/15 bg-paper-3 px-2.5 py-2 text-sm text-ink outline-none focus:border-flame/60"
                  />
                  <div className="mt-2 flex gap-2">
                    <button type="button" disabled={!pendingNote || noteText.trim() === ""} onClick={saveNote} className="inline-flex h-9 cursor-pointer items-center rounded-full bg-ink px-4 text-xs font-semibold text-paper transition-colors hover:bg-flame disabled:cursor-not-allowed disabled:opacity-40">
                      Add note
                    </button>
                    <button type="button" disabled={!pendingNote} onClick={() => { setPendingNote(null); setNoteText(""); }} className="inline-flex h-9 cursor-pointer items-center rounded-full border border-ink/15 px-3 text-xs font-medium text-ink transition-colors hover:border-ink/40 disabled:cursor-not-allowed disabled:opacity-40">
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="rounded-xl border border-ink/10 bg-white p-3.5">
              <div className="flex flex-wrap gap-1.5">
                <button type="button" disabled={marks.length === 0} onClick={() => setMarks((current) => current.slice(0, -1))} className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-ink/15 px-3 text-[11.5px] font-medium text-ink transition-colors hover:border-ink/40 disabled:cursor-not-allowed disabled:opacity-40">
                  <Icon name="undo.webp" size={13} /> Undo last
                </button>
                <button type="button" disabled={marks.filter((m) => m.page === page).length === 0} onClick={() => setMarks((current) => current.filter((m) => m.page !== page))} className="inline-flex h-8 cursor-pointer items-center rounded-full border border-ink/15 px-3 text-[11.5px] font-medium text-ink transition-colors hover:border-ink/40 disabled:cursor-not-allowed disabled:opacity-40">
                  Clear page
                </button>
                <button type="button" disabled={marks.length === 0} onClick={() => setMarks([])} className="inline-flex h-8 cursor-pointer items-center rounded-full border border-ink/15 px-3 text-[11.5px] font-medium text-ink transition-colors hover:border-ink/40 disabled:cursor-not-allowed disabled:opacity-40">
                  Clear all
                </button>
              </div>
              {marks.filter((m) => m.page === page).length > 0 ? (
                <ul className="mt-3 space-y-1.5">
                  {marks.filter((m) => m.page === page).map((mark) => (
                    <li key={mark.id} className="flex items-center gap-2 rounded-lg border border-ink/10 bg-paper-3 px-2.5 py-1.5 text-xs text-ink">
                      <span className="min-w-0 flex-1 truncate">{markLabel(mark)}</span>
                      <button type="button" aria-label={`Delete ${markLabel(mark)}`} onClick={() => setMarks((current) => current.filter((each) => each.id !== mark.id))} className="inline-flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded-full text-soft transition-colors hover:bg-flame/10 hover:text-flame">
                        <Icon name="trash.webp" size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2.5 text-xs leading-5 text-soft">Nothing here yet — drag on the page to {mode === "note" ? "place a note" : `draw a ${mode}`}.</p>
              )}
            </div>

            <button
              type="button"
              disabled={busy || marks.length === 0}
              onClick={() => void exportMarked()}
              className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-flame px-5 text-sm font-semibold text-white transition-colors hover:bg-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="download.webp" size={17} />}
              {busy ? "Drawing…" : `Download marked PDF (${marks.length} mark${marks.length === 1 ? "" : "s"})`}
            </button>
            {error ? <p role="alert" className={errorBox}>{error}</p> : null}
          </div>
        </div>
      )}
    </div>
  );
}

type RedactBox = { id: string; page: number; left: number; top: number; width: number; height: number };

export function RedactPanel({ onExported }: { onExported: (file: NamedFile, message: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [requestedPage, setRequestedPage] = useState(0);
  const { doc, page, image } = usePdfDoc(file, requestedPage);
  const [boxes, setBoxes] = useState<RedactBox[]>([]);
  const [draft, setDraft] = useState<RedactBox | null>(null);
  const [everywhere, setEverywhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const counterRef = useRef(0);

  const pctAt = (clientX: number, clientY: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { x: ((clientX - rect.left) / rect.width) * 100, y: ((clientY - rect.top) / rect.height) * 100 };
  };

  const boxesFor = (pageIndex: number) => (everywhere ? boxes : boxes.filter((boxEach) => boxEach.page === pageIndex));
  const totalBoxes = everywhere ? boxes.length * (doc?.sizes.length ?? 0) : boxes.length;

  const exportRedacted = async () => {
    if (!doc || busy) return;
    if (boxes.length === 0) {
      setError("Draw at least one black box over what must disappear.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { PDFDocument } = await import("pdf-lib");
      const out = await PDFDocument.create();
      const indices = doc.sizes.map((_, index) => index);
      const { images } = await renderPdfPages(doc.buffer, indices);
      for (let i = 0; i < indices.length; i += 1) {
        setProgress(`Redacting page ${i + 1} of ${indices.length}…`);
        const src = images[i];
        if (!src) throw new Error("A page couldn’t be rendered for redaction. Try a smaller file.");
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("This browser couldn’t draw the pages. Please try again.");
        ctx.drawImage(img, 0, 0);
        ctx.fillStyle = "#000";
        for (const redactBox of boxesFor(i)) {
          ctx.fillRect(
            (redactBox.left / 100) * canvas.width,
            (redactBox.top / 100) * canvas.height,
            (redactBox.width / 100) * canvas.width,
            (redactBox.height / 100) * canvas.height,
          );
        }
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
        if (!blob) throw new Error("This browser couldn’t save a redacted page. Please try again.");
        const embedded = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
        const size = doc.sizes[i];
        const outPage = out.addPage([size.width, size.height]);
        outPage.drawImage(embedded, { x: 0, y: 0, width: size.width, height: size.height });
      }
      const bytes = await out.save();
      const made = bytesFile(bytes, `${fileStem(doc.file.name)}-redacted.pdf`);
      onExported(
        made,
        `Redacted PDF ready — ${totalBoxes} box${totalBoxes === 1 ? "" : "es"} burned in. The covered words are removed, not hidden under paint; redacted pages are pictures now.`,
      );
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : "Redaction didn’t finish. Please try again.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const shownBoxes = [...boxesFor(page), ...(draft && (everywhere || draft.page === page) ? [draft] : [])];

  return (
    <div className={box}>
      <p className="text-sm font-medium text-ink">Black out what must not be read again</p>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-soft">
        Drag boxes over names, numbers or passages. The exported PDF burns the boxes into page pictures — the covered
        words are <strong className="text-ink">gone</strong>, not hidden under paint with the text still inside. The
        trade-off: redacted pages become pictures, so their text can’t be selected any more.
      </p>
      {!file ? (
        <div className="mt-3 max-w-xl">
          <FileDrop label="Choose a PDF to redact" hint="PDF" icon="picture.webp" onPick={(picked) => { setFile(picked); setBoxes([]); setDraft(null); setRequestedPage(0); setError(null); }} />
        </div>
      ) : (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-[1fr_280px]">
          <div>
            <PageNav page={page} total={doc?.sizes.length ?? 0} onPage={setRequestedPage} />
            <div ref={wrapRef} className="relative mt-3 w-full select-none overflow-hidden rounded-lg border border-ink/15 bg-white shadow-sm">
              {image && doc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image} alt="" className="block w-full" draggable={false} />
              ) : (
                <div style={{ aspectRatio: doc ? `${doc.sizes[page]?.width ?? 1}/${doc.sizes[page]?.height ?? 1.3}` : "1/1.3" }} className="flex items-center justify-center bg-paper-3 text-sm text-soft">
                  Loading page…
                </div>
              )}
              {shownBoxes.map((redactBox) => (
                <div
                  key={redactBox.id}
                  className="pointer-events-none absolute border border-white/80 bg-black"
                  style={{ left: `${redactBox.left}%`, top: `${redactBox.top}%`, width: `${redactBox.width}%`, height: `${redactBox.height}%` }}
                />
              ))}
              <div
                className="absolute inset-0 cursor-crosshair touch-none"
                role="presentation"
                aria-label={`Page ${page + 1}: drag to draw a redaction box`}
                onPointerDown={(event) => {
                  const at = pctAt(event.clientX, event.clientY);
                  if (!at) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setError(null);
                  counterRef.current += 1;
                  setDraft({ id: `r${counterRef.current}`, page, left: at.x, top: at.y, width: 0, height: 0 });
                }}
                onPointerMove={(event) => {
                  if (!draft) return;
                  const at = pctAt(event.clientX, event.clientY);
                  if (!at) return;
                  // The drag start is the corner with the smallest left/top so far.
                  setDraft({
                    ...draft,
                    left: Math.min(draft.left, at.x),
                    top: Math.min(draft.top, at.y),
                    width: Math.abs(at.x - draft.left),
                    height: Math.abs(at.y - draft.top),
                  });
                }}
                onPointerUp={() => {
                  if (!draft) return;
                  const finished = draft;
                  setDraft(null);
                  if (finished.width < 1 || finished.height < 0.8) return;
                  setBoxes((current) => [...current, finished]);
                }}
                onPointerCancel={() => setDraft(null)}
              />
            </div>
            <p className="mt-2 text-xs text-soft">
              {boxesFor(page).length} box{boxesFor(page).length === 1 ? "" : "es"} on this page{busy ? ` · ${progress}` : ""}
            </p>
          </div>

          <div className="space-y-4">
            <div className="rounded-xl border border-ink/10 bg-white p-3.5">
              <label className="flex cursor-pointer items-start gap-2 text-sm leading-6 text-ink">
                <input type="checkbox" checked={everywhere} onChange={(event) => setEverywhere(event.target.checked)} className="mt-1 h-4 w-4 flex-none accent-[#c8471f]" />
                Same boxes on every page
                <span className="block text-xs leading-5 text-soft">Useful for a header or footer that repeats. Boxes drawn on any page apply everywhere.</span>
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" disabled={boxes.length === 0} onClick={() => setBoxes((current) => current.slice(0, -1))} className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-ink/15 bg-white px-3 text-[11.5px] font-medium text-ink transition-colors hover:border-ink/40 disabled:cursor-not-allowed disabled:opacity-40">
                <Icon name="undo.webp" size={13} /> Undo last
              </button>
              <button type="button" disabled={everywhere ? boxes.length === 0 : boxes.filter((b) => b.page === page).length === 0} onClick={() => setBoxes((current) => (everywhere ? [] : current.filter((b) => b.page !== page)))} className="inline-flex h-8 cursor-pointer items-center rounded-full border border-ink/15 bg-white px-3 text-[11.5px] font-medium text-ink transition-colors hover:border-ink/40 disabled:cursor-not-allowed disabled:opacity-40">
                {everywhere ? "Clear all" : "Clear page"}
              </button>
            </div>
            <button
              type="button"
              disabled={busy || boxes.length === 0}
              onClick={() => void exportRedacted()}
              className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-flame px-5 text-sm font-semibold text-white transition-colors hover:bg-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="download.webp" size={17} />}
              {busy ? progress || "Redacting…" : `Download redacted PDF (${totalBoxes} box${totalBoxes === 1 ? "" : "es"})`}
            </button>
            {error ? <p role="alert" className={errorBox}>{error}</p> : null}
            <p className="text-[11px] leading-5 text-soft">
              Double-check every page before sending — redaction is permanent, and the original file should be kept
              somewhere safe, or destroyed.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export function ProtectPanel({ onExported }: { onExported: (file: NamedFile, message: string) => void }) {
  const [mode, setMode] = useState<"encrypt" | "decrypt">("encrypt");
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (!file || busy) return;
    setError(null);
    if (mode === "encrypt") {
      if (password.length < 4) {
        setError("Choose a password of at least 4 characters.");
        return;
      }
      if (password !== confirm) {
        setError("The two passwords don’t match.");
        return;
      }
    }
    setBusy(true);
    try {
      const bytes = await readFileBuffer(file);
      if (mode === "encrypt") {
        const out = await protectPdf(bytes, password);
        onExported(
          bytesFile(out, `${fileStem(file.name)}-protected.pdf`),
          "Protected PDF ready — it opens with your password (AES-256) in any modern reader. Keep the password somewhere safe; it can’t be recovered.",
        );
      } else {
        const out = await unprotectPdf(bytes, password);
        onExported(
          bytesFile(out, `${fileStem(file.name)}-unlocked.pdf`),
          "Unlocked copy ready — no password needed any more. Pages and text are kept; fillable form fields are not carried over.",
        );
      }
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : "That didn’t work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    "mt-1 h-10 w-full rounded-lg border border-ink/15 bg-white px-3 text-sm text-ink outline-none focus:border-flame/60";

  return (
    <div className={box}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium text-ink">{mode === "encrypt" ? "Add a password to a PDF" : "Remove a PDF’s password"}</p>
        <span className="flex rounded-full border border-ink/15 bg-white p-0.5">
          {(["encrypt", "decrypt"] as const).map((each) => (
            <button
              key={each}
              type="button"
              aria-pressed={mode === each}
              onClick={() => { setMode(each); setError(null); }}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors",
                mode === each ? "bg-ink text-paper" : "text-soft hover:text-ink",
              )}
            >
              <Icon name="lock.webp" size={14} />
              {each === "encrypt" ? "Add password" : "Remove password"}
            </button>
          ))}
        </span>
      </div>
      <p className="mt-1.5 max-w-2xl text-xs leading-5 text-soft">
        {mode === "encrypt"
          ? "Encrypts the PDF in your browser (AES-256). The password is never sent anywhere, and DocUnfold cannot recover it — store it in a password manager. Note the editor and tools can’t open encrypted files; use “Remove password” to bring one back."
          : "For a PDF you have the password for: unlock it into a plain copy DocUnfold can edit. Pages and text are kept; fillable form fields are not carried into the copy."}
      </p>

      <div className="mt-3 max-w-xl">
        <FileDrop label={file ? file.name : "Choose a PDF"} hint="PDF" icon="lock.webp" onPick={(picked) => { setFile(picked); setError(null); }} />
      </div>

      <div className="mt-3 grid max-w-xl gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs font-medium text-soft">{mode === "encrypt" ? "New password" : "Current password"}</span>
          <input type="password" value={password} autoComplete="off" onChange={(event) => setPassword(event.target.value)} className={inputCls} placeholder={mode === "decrypt" ? "Leave empty to try an empty password" : "At least 4 characters"} />
        </label>
        {mode === "encrypt" ? (
          <label className="block">
            <span className="text-xs font-medium text-soft">Type it again</span>
            <input type="password" value={confirm} autoComplete="off" onChange={(event) => setConfirm(event.target.value)} className={inputCls} />
          </label>
        ) : null}
      </div>

      <button
        type="button"
        disabled={!file || busy}
        onClick={() => void run()}
        className="mt-4 inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-flame px-5 text-sm font-semibold text-white transition-colors hover:bg-ink disabled:cursor-not-allowed disabled:opacity-40"
      >
        {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="lock.webp" size={17} />}
        {busy ? "Working…" : mode === "encrypt" ? "Add password protection" : "Remove the password"}
      </button>
      {error ? <p role="alert" className={errorBox + " mt-3 max-w-xl"}>{error}</p> : null}
    </div>
  );
}
