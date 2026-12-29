"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { DocumentFont } from "@/lib/fonts/document";
import {
  barsOf,
  blockAtSize,
  displaySizeOf,
  firstBaseline,
  fittedResets,
  fittedSizes,
  layoutChanged,
  layoutRetyped,
  movedBlock,
  printedLineCover,
  retypedBlocks,
  setLinesOf,
  settledPage,
  textBox,
  type Layout,
  type Rect,
  type Setting,
} from "@/lib/fonts/layout";
import { ligate } from "@/lib/fonts/ligatures";
import { joinsOf, resolveFont, type ResolvedFont } from "@/lib/fonts/resolve";
import { clamp, cn } from "@/lib/format";
import type { Composed } from "@/lib/image/compose";
import { drawPicture, type PictureDrawing } from "@/lib/image/render";
import { clampCover, sampleInkPaper } from "@/lib/image/cleanup";
import { eraseRegions } from "@/lib/image/erase";
import { decodePicture } from "@/lib/image/import";
import { readBlockStyle, type StyleReading } from "@/lib/image/stylefit";
import { movedOf, roomForWide, shiftedBlock, shiftedLayout, type Shift } from "@/lib/image/reflow";
import type { SourceType } from "@/lib/types";
import type { PageState, TextBlock } from "@/lib/types";

type Picture = { data: ArrayBuffer; type: string };

export type PageCanvasProps = {
  page: PageState;
  imageUrl?: string;
  /** The PDF a page of its own text was read from, drawn again finely where it is redrawn. */
  pdfSource?: ArrayBuffer;
  /** The picture a page was read from, drawn again at full size where it is redrawn. */
  bitmap?: Picture;
  /** The imported file, as it was opened. */
  sourceType?: SourceType;
  source?: ArrayBuffer | null;
  fonts: DocumentFont[];
  scale: number;
  selectedBlockId: string | null;
  addTextMode: boolean;
  onSelectBlock: (blockId: string | null) => void;
  onPlaceText: (x: number, y: number) => void;
  /** How the changed text of a picture was last drawn. */
  onComposed?: (composed: Map<string, Composed>) => void;
  /** The size changed text is set at, where it was shrunk to stay in its place. */
  onFitted?: (sizes: Map<string, number>) => void;
  /** The page as its editor has set it, where that differs from how it is stored. */
  onDisplayed?: (page: PageState) => void;
  /** Move a changed block by `dx`/`dy` page points: drag it, or nudge it with the arrow keys. */
  onMoveBlock?: (blockId: string, dx: number, dy: number) => void;
  /** Set a block's text from the on-page editor: double-click a block to type in place. */
  onUpdateText?: (blockId: string, text: string) => void;
  /** Group one on-page editing session into a single history entry. */
  onBeginTextEdit?: () => void;
  onEndTextEdit?: () => void;
  /** The weight and slant measured off the rendered page for the block just edited. */
  onCorrectStyle?: (blockId: string, style: StyleReading) => void;
};

const NO_SHIFTS: Shift[] = [];

/** A cover's identity for its texture patch: the block and where it lies. */
const coverKey = (blockId: string, cover: Rect) =>
  `${blockId}:${cover.x.toFixed(2)},${cover.y.toFixed(2)},${cover.width.toFixed(2)},${cover.height.toFixed(2)}`;

/**
 * Covers for a changed block in the live preview: its layout's covers once
 * laid out, and until then (or if laying out never arrives) covers over its
 * printed lines — the live text shows the whole block, so the words it
 * replaced must not show beside or behind it, above all where the new words
 * are shorter than the old ones they stand in for.
 */
const liveCovers = (block: TextBlock, laid: Rect[] | undefined, editing = false): Rect[] => {
  const base =
    laid ?? ((block.edited || editing) && !block.isNew ? (block.lines ?? []).map(printedLineCover(block)) : []);
  // A dragged block's old words are still printed where they were: cover
  // them there as well, or they show behind the moved ones — doubled and
  // heavier wherever the two overlap.
  if (!block.isNew && (block.edited || editing) && block.printed?.length && movedOf(block)) {
    return [...base, ...block.printed.map(printedLineCover(block))];
  }
  return base;
};

type Source = { sourceType?: SourceType; source?: ArrayBuffer | null; bitmap?: Picture };

/** The changed words of a block of the page's own text, set on the page as they are typed. */
type Retyped = { layout: Layout; font: ReturnType<typeof resolveFont> };

type Redrawn = PictureDrawing & { of: PageState };

/**
 * The word under a point, as a range in the block's text: the printed (or
 * laid-out) line nearest the point, the place along it the point falls by
 * measuring the words before it, then out to the word's edges — and that
 * into the block's own text, by finding the line there in its turn.
 * Nothing where the line isn't in the block's text as it stands.
 */
function wordRangeAt(
  block: TextBlock,
  lines: Array<{ text: string; x: number; baseline: number; size: number }>,
  px: number,
  py: number,
  font: ResolvedFont,
  letterSpacing: number,
): { start: number; end: number } | null {
  if (!lines.length) return null;
  const line = lines.reduce((best, each) => (Math.abs(each.baseline - py) < Math.abs(best.baseline - py) ? each : best), lines[0]);
  if (!(line.size > 0)) return null;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return null;
  context.font = `${font.italic ? "italic " : ""}${font.weight} 100px ${font.css}`;
  const widthOf = (value: string) => (context.measureText(value).width * line.size) / 100 + letterSpacing * line.size * value.length;
  const local = Math.max(0, px - line.x);
  let lo = 0;
  let hi = line.text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (widthOf(line.text.slice(0, mid)) <= local) lo = mid;
    else hi = mid - 1;
  }
  let at = Math.min(lo, line.text.length - 1);
  if (at < 0) return null;
  let start = at;
  let end = at;
  while (start > 0 && !/\s/.test(line.text[start - 1])) start -= 1;
  while (end < line.text.length && !/\s/.test(line.text[end])) end += 1;
  if (start === end) return null;
  let cursor = 0;
  let lineStart = -1;
  for (const each of lines) {
    const found = block.text.indexOf(each.text, cursor);
    if (found < 0) return null;
    if (each === line) lineStart = found;
    cursor = found + each.text.length;
    if (each === line) break;
  }
  if (lineStart < 0) return null;
  return { start: lineStart + start, end: lineStart + end };
}

/**
 * The page drawn the way it is saved: `drawPicture`, the same drawing the
 * JPEG, the PNG and the PDF export use. It is shown in place of the page's
 * own image once anything on the page changed. Until then, a page of a PDF's
 * own text keeps its image with its changed words set on top as they are typed.
 */
function useRedrawnPicture(
  page: PageState,
  imageUrl: string | undefined,
  pdfSource: ArrayBuffer | undefined,
  fonts: DocumentFont[],
  onComposed?: (composed: Map<string, Composed>) => void,
  source?: Source,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<Redrawn | null>(null);
  // A page of the PDF's own text has no words read from a picture: its changed words can be set on it as they are typed.
  const original = page.sourcePageIndex !== null && !page.blocks.some((block) => block.ocr);
  const needed = Boolean(imageUrl) && (!original || page.blocks.some((block) => block.edited || block.isNew));
  useEffect(() => {
    if (!needed || !imageUrl) return;
    let cancelled = false;
    const draw = async () => {
      const from = original && pdfSource
        ? { sourceType: "application/pdf", source: pdfSource, fonts, imageUrl }
        : { sourceType: source?.sourceType, source: source?.source, fonts, imageUrl, bitmap: source?.bitmap };
      const drawing = await drawPicture(page, from, { only: original });
      const target = canvas.current;
      if (cancelled || !target) return;
      // Swapped in all at once, so typing doesn't flicker.
      target.width = drawing.canvas.width;
      target.height = drawing.canvas.height;
      target.getContext("2d")!.drawImage(drawing.canvas, 0, 0);
      setDrawn({ ...drawing, of: page });
      onComposed?.(drawing.composed);
    };
    // Redrawing takes a moment, so it waits for a pause rather than slow typing down.
    const timer = window.setTimeout(() => void draw().catch(() => undefined), 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [needed, imageUrl, pdfSource, original, page, fonts, source, onComposed]);

  const now = drawn?.of === page ? drawn : null;
  return {
    canvas,
    needed,
    original,
    // A page of the PDF's own text, its changed words set on it as they are typed.
    live: Boolean(imageUrl) && original,
    drawn: now,
    composed: drawn?.composed ?? null,
    shifts: now?.shifts ?? NO_SHIFTS,
    // The drawing on screen is of this page as it is now.
    settled: now !== null,
  };
}

type FontMetrics = { ascent: number; descent: number };

const measured = new Map<string, FontMetrics>();

/** How far a font reaches above and below its baseline, as fractions of its size. */
function fontMetrics(font: string, loads: number): FontMetrics {
  const key = `${loads}|${font}`;
  let metrics = measured.get(key);
  if (!metrics) {
    metrics = { ascent: 0.9, descent: 0.23 };
    const context = document.createElement("canvas").getContext("2d");
    if (context) {
      context.font = font;
      const probe = context.measureText("Hg");
      if (probe.fontBoundingBoxAscent) {
        metrics = { ascent: probe.fontBoundingBoxAscent / 100, descent: probe.fontBoundingBoxDescent / 100 };
      }
    }
    measured.set(key, metrics);
  }
  return metrics;
}

/** Counts font downloads finishing, so measurements are retaken. */
function useFontLoads(): number {
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    const refresh = () => setLoads((count) => count + 1);
    document.fonts.addEventListener("loadingdone", refresh);
    return () => document.fonts.removeEventListener("loadingdone", refresh);
  }, []);
  return loads;
}

/** What the layout of retyped text needs to know of a block. */
function settingsFor(page: PageState, fonts: DocumentFont[], loads: number, fitted: Map<string, number>) {
  const context = document.createElement("canvas").getContext("2d")!;
  const settings = new Map<string, Setting & { font: Retyped["font"] }>();
  for (const block of retypedBlocks(page)) {
    const value = block.text.trim();
    const font = resolveFont(block, value || block.originalText, fonts);
    const own = fitted.get(block.id) ?? block.fontSize;
    const css = `${font.italic ? "italic " : ""}${font.weight} 100px ${font.css}`;
    const metrics = fontMetrics(css, loads);
    const perEm = block.letterSpacing ?? 0;
    /** How wide words are in this face, at any size. */
    const widthIn = (face: ReturnType<typeof resolveFont>) => {
      const faceCss = `${face.italic ? "italic " : ""}${face.weight} 100px ${face.css}`;
      return (text: string, at: number) => {
        context.font = faceCss;
        context.fontKerning = "normal";
        return (context.measureText(ligate(text, joinsOf(face))).width * at) / 100 + perEm * at * [...text].length;
      };
    };
    settings.set(block.id, {
      text: value,
      font,
      metrics,
      measure: (text) => widthIn(font)(text, own),
      // Words set bold or italic in a block that isn't, in that face.
      styled: (text, look) => widthIn(resolveFont({ ...block, bold: look.bold ?? block.bold, italic: look.italic ?? block.italic }, text, fonts))(text, own),
      measured: (at) => ({ text: value, measure: (text) => widthIn(font)(text, at), metrics }),
    });
  }
  return settings;
}

/**
 * Where the lines of the changed blocks of a PDF's own text go, measured as
 * the exports measure them. Text that doesn't fit is set smaller; words that
 * took the room of what follows set the page down from there.
 */
async function laidOut(page: PageState, fonts: DocumentFont[], loads: number) {
  const plain = settingsFor(page, fonts, loads, new Map());
  let layouts = await layoutRetyped(page, (block) => plain.get(block.id)!);
  const sized = (from: Map<string, Layout>) => {
    const fitted = fittedSizes(page, from);
    const sizes = fitted.size ? fitted : new Map<string, number>();
    return { sizes, settings: sizes.size ? settingsFor(page, fonts, loads, sizes) : plain };
  };
  let { sizes, settings } = sized(layouts);
  if ([...sizes.keys()].some((id) => layouts.get(id)?.size === undefined)) layouts = await layoutRetyped(page, (block) => settings.get(block.id)!);
  // Words of a picture's block that cannot stand on their printed lines are set afresh there, as the page is drawn.
  const resets = fittedResets(page, layouts);
  for (const [id, size] of resets) {
    const block = page.blocks.find((each) => each.id === id);
    if (!block) continue;
    let atSize = size;
    let fresh = settingsFor({ ...page, blocks: [blockAtSize(block, atSize)] }, fonts, loads, new Map()).get(id)!;
    let layout: Layout = { lines: [], kept: [], covers: [], reset: true };
    for (let round = 0; round < 2; round += 1) {
      layout = { ...layoutChanged({ ...blockAtSize(block, atSize), reset: true }, page, fresh.text, fresh.measure, fresh.metrics), reset: true };
      const smaller = layout.lines[0]?.size;
      if (smaller === undefined || smaller >= atSize * 0.995) break;
      atSize = smaller;
      fresh = settingsFor({ ...page, blocks: [blockAtSize(block, atSize)] }, fonts, loads, new Map()).get(id)!;
    }
    const first = block.printed?.[0];
    if (first && block.lines?.length && layout.lines.length) {
      const own = block.original?.fontSize ?? block.fontSize;
      const lift = first.baseline - layout.lines[0].baseline;
      layout.lines = layout.lines.map((line) => ({ ...line, baseline: line.baseline + lift }));
      layout.covers = [{ x: Math.min(...block.lines.map((line) => line.x)) - own * 0.3, y: Math.min(...block.lines.map((line) => line.baseline)) - own * 1.05, width: Math.max(...block.lines.map((line) => line.x + line.width)) - Math.min(...block.lines.map((line) => line.x)) + own * 0.6, height: own * 1.4 }];
    }
    layouts.set(id, layout);
    sizes.set(id, fresh.measure(layout.lines[0]?.text ?? fresh.text) > 0 ? (layout.size ?? layout.lines[0]?.size ?? size) : size);
    plain.set(id, fresh);
  }
  if (resets.size) return { layouts, fitted: sizes };
  for (let pass = 0; pass < 3; pass += 1) {
    const wide = page.blocks.flatMap((block) => {
      const layout = layouts.get(block.id);
      return layout?.wide ? [{ block, layout }] : [];
    });
    const room = roomForWide(page, wide);
    if (!room.shifts.length) break;
    const moved = page.blocks.flatMap((block) => {
      const layout = layouts.get(block.id);
      return layout?.moved?.length ? [movedBlock(block, layout)] : [];
    });
    const again = settingsFor(page, fonts, loads, sizes);
    for (const block of moved) again.set(block.id, (settings.get(block.id) ?? plain.get(block.id))!);
    layouts = await layoutRetyped(page, (block) => again.get(block.id) ?? settings.get(block.id)!, room.shifts);
    ({ sizes, settings } = sized(layouts));
  }
  return { layouts, fitted: sizes };
}

/** The room made for words set past a column, by the last block that needed it. */
function wideAt(layouts: Map<string, Layout>): Shift[] {
  let at: Shift[] = NO_SHIFTS;
  for (const layout of layouts.values()) if (layout.wideAt?.length) at = layout.wideAt;
  return at;
}

const NONE = { layouts: new Map<string, Layout>(), fitted: new Map<string, number>() };

/** Where the lines of the changed blocks of a PDF's own text go. Text that doesn't fit is set smaller. */
function useRetyped(page: PageState, fonts: DocumentFont[], loads: number) {
  const [laid, setLaid] = useState<{ layouts: Map<string, Layout>; fitted: Map<string, number> }>(NONE);
  useEffect(() => {
    if (typeof document === "undefined" || retypedBlocks(page).length === 0) {
      queueMicrotask(() => setLaid((was) => (was === NONE ? was : NONE)));
      return;
    }
    let gone = false;
    const timer = window.setTimeout(() => {
      void laidOut(page, fonts, loads).then(({ layouts, fitted }) => {
        if (!gone) setLaid({ layouts, fitted });
      });
    }, 0);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [page, fonts, loads]);
  return laid;
}

/** The box around a retyped block's lines, wherever they now are. */
function reachOf(block: TextBlock, { layout }: Retyped) {
  // A dragged block's kept lines stand with it at its new place, below the
  // lines that were retyped, and are part of its box there.
  const lines = [
    ...setLinesOf(layout),
    ...(movedOf(block)
      ? layout.kept.map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width, size: undefined }))
      : []),
  ];
  // With all its text deleted, the block stays where it was, to be clicked.
  if (lines.length === 0) return block;
  const x = Math.min(...lines.map((line) => line.x));
  const y = Math.min(...lines.map((line) => line.baseline - (line.size ?? block.fontSize) * 0.9));
  return {
    x,
    y,
    width: Math.max(...lines.map((line) => line.x + line.width)) - x,
    height: Math.max(...lines.map((line) => line.baseline + (line.size ?? block.fontSize) * 0.25)) - y,
  };
}

/** The box around a redrawn block's words as they are now. */
function boundsOf(block: TextBlock, composed: Composed | undefined) {
  const placed = composed?.placed;
  if (!placed?.length) return block;
  const size = composed?.fontSize ?? block.fontSize;
  const slope = Math.tan(((block.angle ?? 0) * Math.PI) / 180);
  const x = Math.min(...placed.map((piece) => piece.x));
  const y = Math.min(...placed.map((piece) => piece.baseline + Math.min(0, slope * piece.width) - size * 0.9));
  return {
    x,
    y,
    width: Math.max(...placed.map((piece) => piece.x + piece.width)) - x,
    height: Math.max(...placed.map((piece) => piece.baseline + Math.max(0, slope * piece.width) + size * 0.25)) - y,
  };
}

function labelFor(block: TextBlock, index: number): string {
  const text = block.text.trim();
  if (!text) return `Edit deleted text block ${index + 1}`;
  return `Edit text: ${text.slice(0, 54)}${text.length > 54 ? "…" : ""}`;
}

/**
 * The visible page is the original rendered as an image. Editable blocks sit
 * on top as transparent hotspots. Once a block changes, the page is drawn
 * again the way it will be saved — the whole page, changed words set in their
 * place — and that drawing is shown in place of the image.
 */
export function PageCanvas({
  page,
  imageUrl,
  fonts,
  scale,
  selectedBlockId,
  addTextMode,
  onSelectBlock,
  onPlaceText,
  onComposed,
  onFitted,
  onDisplayed,
  onMoveBlock,
  onUpdateText,
  onBeginTextEdit,
  onEndTextEdit,
  onCorrectStyle,
  pdfSource,
  bitmap,
  sourceType,
  source,
}: PageCanvasProps) {
  const fontLoads = useFontLoads();
  // The imported file is held steady, so a drawing isn't made again for every letter typed.
  const file = useMemo<Source>(() => ({ sourceType, source, bitmap }), [sourceType, source, bitmap]);
  const { canvas: drawing, needed: redraws, composed, shifts, settled, drawn, live } = useRedrawnPicture(page, imageUrl, pdfSource, fonts, onComposed, file);
  // The changed words of a PDF's own text are set on the page as they are typed, until the page is drawn.
  const own = live ? page : null;
  const { layouts, fitted } = useRetyped(own ?? EMPTY_PAGE, fonts, fontLoads);
  const retyped = useMemo(() => {
    const result = new Map<string, Retyped>();
    if (!own) return result;
    for (const [id, layout] of layouts) {
      const block = own.blocks.find((each) => each.id === id);
      if (block) result.set(id, { layout, font: resolveFont(block, "", fonts) });
    }
    return result;
  }, [layouts, own, fonts]);
  useEffect(() => {
    onFitted?.(fitted);
  }, [fitted, onFitted]);
  // The page as it is seen: a block shrunk to fit, or moved by words above it, is so here.
  const drawnPage = drawn ? settledPage(drawn.shown) : null;
  const shown = drawnPage && drawnPage.blocks.some((block, index) => block !== page.blocks[index]) ? drawnPage : page;
  useEffect(() => {
    onDisplayed?.(shown);
  }, [shown, onDisplayed]);

  const [drag, setDrag] = useState<{ id: string; startX: number; startY: number; dx: number; dy: number; moved: boolean } | null>(null);

  // Editing in place on the page: double-click a block and type where it
  // stands, its printed lines covered, until click-away commits or Escape
  // puts its text back as it was when editing began.
  const [editing, setEditing] = useState<{ pageId: string; id: string } | null>(null);
  const editingId = editing && editing.pageId === page.id ? editing.id : null;
  const editOrigin = useRef("");
  // The word a double-click landed on, to select in place of the whole block.
  const pendingRange = useRef<{ start: number; end: number } | null>(null);
  const beginEdit = (block: TextBlock, range: { start: number; end: number } | null = null) => {
    if (addTextMode || !onUpdateText) return;
    pendingRange.current = range;
    editOrigin.current = block.text;
    setEditing({ pageId: page.id, id: block.id });
    onSelectBlock(block.id);
    onBeginTextEdit?.();
  };
  const endEdit = () => {
    // Keep the weight and slant measured off the page: the settled drawing
    // and later edits read the flags, and must not flip away from what was
    // just seen matching the print.
    if (editingId && liveReading && (liveReading.bold !== undefined || liveReading.italic !== undefined)) {
      onCorrectStyle?.(editingId, liveReading);
    }
    setEditing(null);
    onEndTextEdit?.();
  };

  const handleSurfaceClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!addTextMode) {
      onSelectBlock(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / scale, 0, page.width - 12);
    const y = clamp((event.clientY - rect.top) / scale, 0, page.height - 12);
    onPlaceText(x, y);
  };

  // Covers, and words set on the page as they are typed, are shown until the page is drawn with them on.
  const covering = !redraws || (live && !settled);

  // The picture decoded, so a changed word's cover can be the page's own
  // texture with the old word taken out of it — the same erasure the settled
  // drawing and the exports make — instead of a flat rectangle in the
  // block's one sampled paper colour, which announces itself on any wash,
  // pattern or photograph behind the words.
  const [decoded, setDecoded] = useState<{ from: Picture; bits: ImageBitmap } | null>(null);
  useEffect(() => {
    if (!bitmap) return;
    let cancelled = false;
    let bits: ImageBitmap | null = null;
    decodePicture(bitmap.data, bitmap.type)
      .then((decodedBits) => {
        bits = decodedBits;
        if (cancelled) bits.close();
        else setDecoded({ from: bitmap, bits });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      bits?.close();
    };
  }, [bitmap]);
  const picture = decoded && decoded.from === bitmap ? decoded.bits : null;

  // The page's own image as a canvas, so the block being edited can be
  // measured as it was rendered — for a block imported before its weight
  // and slant were read at import, the words typed under it are still set
  // as heavily as they were printed.
  const [pageBits, setPageBits] = useState<{ from?: string; canvas: HTMLCanvasElement } | null>(null);
  useEffect(() => {
    if (!imageUrl) return;
    let live = true;
    const image = new Image();
    image.onload = () => {
      if (!live) return;
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth || image.width;
      canvas.height = image.naturalHeight || image.height;
      canvas.getContext("2d")?.drawImage(image, 0, 0);
      setPageBits({ from: imageUrl, canvas });
    };
    image.onerror = () => {
      if (live) setPageBits(null);
    };
    image.src = imageUrl;
    return () => {
      live = false;
    };
  }, [imageUrl]);
  const pageCanvas = pageBits && pageBits.from === imageUrl ? pageBits.canvas : null;

  const [liveStyle, setLiveStyle] = useState<{ id: string; reading: StyleReading } | null>(null);
  const liveStyleLines = useRef<TextBlock["lines"]>(null);
  useEffect(() => {
    if (!editingId || !pageCanvas) return;
    const target = page.blocks.find((each) => each.id === editingId);
    // A picture block is measured too: its flags are the matcher's guess at
    // its weight, and the live words should be set in the weight as printed,
    // then kept that way when the edit ends.
    if (!target || target.isNew || !target.lines?.length) return;
    if (liveStyleLines.current === target.lines) return;
    liveStyleLines.current = target.lines;
    const font = target.docFont ? fonts.find((each) => each.key === target.docFont) : undefined;
    if (font?.embedded) return;
    const context = pageCanvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    let live = true;
    void readBlockStyle(context, target, pageCanvas.width / page.width, fonts).then((reading) => {
      if (live) setLiveStyle({ id: editingId, reading });
    });
    return () => {
      live = false;
    };
  }, [editingId, pageCanvas, fonts, page]);
  const liveReading = editingId && liveStyle?.id === editingId ? liveStyle.reading : undefined;

  const coverPatches = useMemo(() => {
    const patches = new Map<string, string>();
    // A picture's decoded bitmap, or a PDF page's own image: either way the
    // cover under the live words is the page's own paper with the old words
    // taken out of it, not a flat rectangle of the block's colour.
    const bits = picture ?? pageCanvas;
    if (!bits) return patches;
    const px = bits.width / page.width;
    const py = bits.height / page.height;
    const margin = 30;
    for (const block of page.blocks) {
      if (!covering && (settled || editingId !== block.id)) continue;
      for (const raw of liveCovers(block, retyped.get(block.id)?.layout.covers, editingId === block.id)) {
        const cover = clampCover(raw, page.blocks);
        if (!cover) continue;
        try {
          const cx = cover.x * px;
          const cy = cover.y * py;
          const cw = cover.width * px;
          const ch = cover.height * py;
          const ox = Math.max(0, Math.floor(cx) - margin);
          const oy = Math.max(0, Math.floor(cy) - margin);
          const sw = Math.min(bits.width - ox, Math.ceil(cw) + margin * 2);
          const sh = Math.min(bits.height - oy, Math.ceil(ch) + margin * 2);
          if (sw < 2 || sh < 2 || cw < 1 || ch < 1) continue;
          const source = document.createElement("canvas");
          source.width = sw;
          source.height = sh;
          const sourceContext = source.getContext("2d", { willReadFrequently: true })!;
          sourceContext.drawImage(bits, ox, oy, sw, sh, 0, 0, sw, sh);
          const region = { x: cx - ox, y: cy - oy, width: cw, height: ch };
          const sampled = sampleInkPaper(sourceContext, region.x, region.y, region.width, region.height);
          if (sampled) eraseRegions(sourceContext, [{ ...region, ...sampled }]);
          const out = document.createElement("canvas");
          out.width = Math.max(1, Math.round(cw));
          out.height = Math.max(1, Math.round(ch));
          out.getContext("2d")!.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, out.width, out.height);
          patches.set(coverKey(block.id, cover), out.toDataURL());
        } catch {
          // The block's paper colour underneath still covers the old words.
        }
      }
    }
    return patches;
  }, [picture, pageCanvas, covering, page, retyped, editingId, settled]);
  // Words of a PDF's own text moved down by lines set past a column.
  const at = own ? wideAt(layouts) : NO_SHIFTS;

  // Where the on-page editor stands: over the block's lines as they now are
  // (laid out, shifted with the page, or as printed), in its face and size,
  // its first baseline on the printed line's baseline.
  const editStored = editingId ? page.blocks.find((each) => each.id === editingId) : undefined;
  const editBlock = editStored ? (own ? (at.length ? shiftedBlock(at, editStored) : editStored) : editStored) : undefined;
  // The layout as the block's words are shown with it (shifted with the
  // page, as they are in its hotspot), so the editor stands where they stand.
  const editLaidRaw = editingId && editStored ? retyped.get(editingId) : undefined;
  const editLaid =
    editLaidRaw && editStored
      ? {
          ...editLaidRaw,
          layout: editLaidRaw.layout.moved
            ? { ...editLaidRaw.layout, lines: editLaidRaw.layout.lines, kept: [] }
            : shiftedLayout(at, editStored, editLaidRaw.layout),
        }
      : undefined;
  const editLines: Array<{ x: number; width: number; baseline: number; size?: number }> = editLaid
    ? setLinesOf(editLaid.layout)
    : (editBlock?.lines ?? []).map((line) => ({ x: line.x, width: line.width, baseline: line.baseline }));
  const editFontBase = editLaid?.font ?? (editBlock ? resolveFont(editBlock, editBlock.text, fonts) : null);
  // Set as heavily and as leaning as the block was rendered, where that was
  // read off the page just now and the flags didn't say so.
  const editFont =
    editFontBase && liveReading && (liveReading.bold !== undefined || liveReading.italic !== undefined)
      ? {
          ...editFontBase,
          weight: liveReading.bold === undefined ? editFontBase.weight : liveReading.bold ? 700 : 400,
          italic: liveReading.italic === undefined ? editFontBase.italic : liveReading.italic,
        }
      : editFontBase;
  const editSize = editBlock
    ? editLaid
      ? (editLines[0]?.size ?? editLaid.layout.size ?? fitted.get(editBlock.id) ?? displaySizeOf(editBlock))
      : editBlock.fontSize
    : 0;
  const editMetrics = editFont
    ? fontMetrics(`${editFont.italic ? "italic " : ""}${editFont.weight} 100px ${editFont.css}`, fontLoads)
    : { ascent: 0.9, descent: 0.23 };
  const editFirst = editLines[0]?.baseline ?? (editBlock ? editBlock.y + editSize : 0);
  const editLeft = editLines.length ? Math.min(...editLines.map((line) => line.x)) : (editBlock?.x ?? 0);
  const editSpan = editLines.length
    ? Math.max(...editLines.map((line) => line.x + line.width)) - editLeft
    : (editBlock?.width ?? 0);
  const editWidth =
    editBlock && editLines.length === 1 && editBlock.align !== "left"
      ? editLines[0].width
      : Math.max(editSpan, editBlock ? textBox(editBlock, page).width : 0);
  const editHeight = editLines.length
    ? Math.max(...editLines.map((line) => line.baseline)) + editMetrics.descent * editSize - (editFirst - editMetrics.ascent * editSize) + editSize * 0.3
    : editBlock
      ? editSize * editBlock.lineHeight
      : 0;

  return (
    <div
      className={cn(
        "relative select-none overflow-hidden rounded-[2px] bg-white",
        addTextMode && "cursor-crosshair",
      )}
      style={{
        width: page.width * scale,
        height: page.height * scale,
        backgroundColor: page.background,
      }}
      data-page-surface="true"
      onClick={handleSurfaceClick}
    >
      {imageUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={imageUrl}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-fill"
        />
      ) : null}
      {redraws ? (
        <canvas
          // A new one for each picture, so another page's drawing never shows.
          key={`${page.id}:${imageUrl}`}
          ref={drawing}
          data-redrawn="true"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
      ) : null}

      {/* Covers the original ink of changed lines a little past each one,
          where descenders and glyph edges fall. It sits under all the text,
          as it does in the exported PDF. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        {page.blocks.flatMap((block) => {
          if (!covering && (settled || editingId !== block.id)) return [];
          return liveCovers(block, retyped.get(block.id)?.layout.covers, editingId === block.id).flatMap((raw) => {
            const cover = clampCover(raw, page.blocks);
            if (!cover) return [];
            const patch = coverPatches.get(coverKey(block.id, cover));
            return [
              <div
                key={coverKey(block.id, cover)}
                data-cover={block.id}
                className="absolute"
                style={{
                  left: cover.x * scale,
                  top: cover.y * scale,
                  width: cover.width * scale,
                  height: cover.height * scale,
                  backgroundColor: patch ? undefined : block.background,
                  backgroundImage: patch ? `url(${patch})` : undefined,
                  backgroundSize: patch ? `${cover.width * scale}px ${cover.height * scale}px` : undefined,
                }}
              />,
            ];
          });
        })}
      </div>

      <div
        className={cn(
          "absolute inset-0",
          addTextMode && "pointer-events-none",
        )}
      >
        {page.blocks.map((stored, index) => {
          // Where the block is now: where it is drawn, or where longer text above has moved it.
          const laid = retyped.get(stored.id);
          const printed = own ? (at.length ? shiftedBlock(at, stored) : stored) : stored;
          const block = (drawnPage && !live ? drawnPage.blocks[index] : undefined) ?? printed;
          const selected = block.id === selectedBlockId;
          const editingThis = editingId === stored.id;
          const visible = stored.isNew || stored.edited || editingThis;
          // Set on the page here as it is typed, rather than already drawn on it.
          // While this block is being edited in place, these very spans show
          // its words — placed by their baselines, as the settled drawing
          // places them — and the editor over them only takes the typing
          // and shows the caret, so the letters stand on the words being
          // edited instead of wherever a text box's line layout puts them.
          // Once the settled drawing is of this page as it now is, it already
          // shows the editing block's words in the page's own letters: the
          // typeset spans step aside for it, at any zoom.
          const typed = visible && (!imageUrl || (live && !settled) || (editingThis && !settled));
          const here = typed && laid && {
            ...laid,
            layout: laid.layout.moved ? { ...laid.layout, lines: laid.layout.lines, kept: [] } : shiftedLayout(at, stored, laid.layout),
          };
          const label = labelFor(block, index);
          let style: CSSProperties;
          // Height of the strut the not-yet-laid-out words are set by (below).
          let strutPx = 0;

          if (here) {
            const area = reachOf(block, here);
            style = {
              left: area.x * scale,
              top: area.y * scale,
              width: Math.max(8, area.width * scale),
              height: Math.max(4, area.height * scale),
              fontSize: Math.max(3, (fitted.get(block.id) ?? displaySizeOf(block)) * scale),
              lineHeight: block.lineHeight,
              letterSpacing: block.letterSpacing ? `${block.letterSpacing}em` : undefined,
              // Blocks are set without ligatures, as the export sets them. Where the PDF's
              // own text joins its letters and DocUnfold's copy of its font is used, join them.
              fontVariantLigatures: here.font.ligatures && !joinsOf(here.font) ? "common-ligatures" : undefined,
              fontFamily: here.font.css,
              fontWeight: block.id === editingId && liveReading?.bold !== undefined ? (liveReading.bold ? 700 : 400) : here.font.weight,
              fontStyle: block.id === editingId && liveReading?.italic !== undefined ? (liveReading.italic ? "italic" : "normal") : here.font.italic ? "italic" : "normal",
              textAlign: "left",
              color: block.color,
            };
          } else if (!typed) {
            const area = visible && !imageUrl ? boundsOf(block, composed?.get(block.id)) : block;
            style = {
              left: area.x * scale,
              top: area.y * scale,
              width: Math.max(8, area.width * scale),
              height: Math.max(4, area.height * scale),
              overflow: "hidden",
              color: "transparent",
              // The line box spans the page's width, as wide as room is made; it still has to end where the page does.
              clipPath: "inset(0 0 0 max(0px, calc(" + (area.x * scale).toFixed(2) + "px - " + page.width * scale + "px)))",
            };
          } else {
            const font = resolveFont(block, block.text, fonts);
            const slant = font.italic ? "italic " : "";
            const metrics = fontMetrics(`${slant}${font.weight} 100px ${font.css}`, fontLoads);
            // Until laid out, a centred or right-set single line is aligned in
            // its printed line's own frame, as it will be laid out — not in
            // the block's wider box, where it would float away from the line.
            const printedLine = block.lines?.length === 1 && !block.isNew ? block.lines[0] : undefined;
            const box =
              printedLine && block.align !== "left" ? { x: printedLine.x, width: printedLine.width } : textBox(block, page);
            // Put the words' baseline where the printed one is, by a strut
            // ending on it (in the text span below) rather than by where a
            // line box happens to put a baseline: the strut's height is
            // known, so the baseline lands on the printed one whatever the
            // font's metrics say. It is at least the size, and at least as
            // tall as the line box would reach above the baseline, so the
            // words themselves never push the line lower than the strut.
            const renderedSize =
              block.displaySize === undefined && block.fittedSize === undefined
                ? block.fontSize
                : Math.min(block.fontSize, displaySizeOf(block), block.fittedSize ?? Infinity);
            strutPx = Math.max(
              3,
              Math.max(renderedSize, (renderedSize * (block.lineHeight + metrics.ascent - metrics.descent)) / 2) * scale,
            );
            const top = firstBaseline(block, metrics.ascent, metrics.descent) - strutPx / scale;
            const bottom = block.y + block.height;
            style = {
              left: box.x * scale,
              top: top * scale,
              width: Math.max(8, box.width * scale),
              minHeight: Math.max(4, (bottom - top) * scale),
              fontSize: Math.max(3, block.fontSize * scale),
              lineHeight: block.lineHeight,
              letterSpacing: block.letterSpacing ? `${block.letterSpacing}em` : undefined,
              fontFamily: font.css,
              fontWeight: block.id === editingId && liveReading?.bold !== undefined ? (liveReading.bold ? 700 : 400) : font.weight,
              fontStyle: block.id === editingId && liveReading?.italic !== undefined ? (liveReading.italic ? "italic" : "normal") : slant ? "italic" : "normal",
              textAlign: block.align,
              color: block.color,
            };
          }

          // Changed words can be dragged to where they should stand; what was printed there stays where it was, to be taken out.
          const movable = Boolean(onMoveBlock) && !addTextMode && (visible || selected);
          const dragging = drag?.id === block.id && drag.moved;
          if (dragging) style = { ...style, transform: `translate(${drag.dx * scale}px, ${drag.dy * scale}px)` };

          return (
            <button
              key={block.id}
              type="button"
              aria-label={label}
              title={`${label} — double-click to edit in place`}
              className={cn("pdf-block", movable && "cursor-grab touch-none", dragging && "cursor-grabbing")}
              data-block-id={block.id}
              data-selected={selected}
              data-edited={visible}
              data-size={here ? Math.round((fitted.get(block.id) ?? displaySizeOf(block)) * 100) / 100 : undefined}
              data-movable={movable || undefined}
              style={style}
              onPointerDown={(event: ReactPointerEvent<HTMLButtonElement>) => {
                if (!movable) return;
                event.currentTarget.setPointerCapture?.(event.pointerId);
                setDrag({ id: block.id, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0, moved: false });
                onSelectBlock(block.id);
              }}
              onPointerMove={(event: ReactPointerEvent<HTMLButtonElement>) => {
                if (!drag || drag.id !== block.id) return;
                const dx = (event.clientX - drag.startX) / scale;
                const dy = (event.clientY - drag.startY) / scale;
                setDrag({ ...drag, dx, dy, moved: Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 3 });
              }}
              onPointerUp={(event: ReactPointerEvent<HTMLButtonElement>) => {
                if (!drag || drag.id !== block.id) return;
                if (drag.moved) onMoveBlock?.(block.id, drag.dx, drag.dy);
                setDrag(null);
                event.currentTarget.releasePointerCapture?.(event.pointerId);
              }}
              onPointerCancel={() => setDrag(null)}
              onClick={(event) => {
                if (addTextMode) return;
                event.stopPropagation();
                onSelectBlock(block.id);
              }}
              onDoubleClick={(event) => {
                event.stopPropagation();
                // The word under the click, where it can be found in the
                // block's text; the whole block otherwise, as before.
                let range: { start: number; end: number } | null = null;
                const root = event.currentTarget.parentElement?.getBoundingClientRect();
                if (root) {
                  const lines = here
                    ? setLinesOf(here.layout).map((line) => ({
                        text: line.text,
                        x: line.x,
                        baseline: line.baseline,
                        size: line.size ?? here.layout.size ?? fitted.get(block.id) ?? (here.layout.reset ? (block.original?.fontSize ?? block.fontSize) : block.fontSize),
                      }))
                    : (stored.lines ?? []).map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, size: stored.fontSize }));
                  range = wordRangeAt(
                    stored,
                    lines,
                    (event.clientX - root.left) / scale,
                    (event.clientY - root.top) / scale,
                    here ? here.font : resolveFont(stored, stored.text, fonts),
                    stored.letterSpacing ?? 0,
                  );
                }
                beginEdit(stored, range);
              }}
            >
              {here ? (
                // A dragged block's kept lines are shown at its new place too:
                // their printed pixels stay behind at the old one (covered).
                [
                  ...setLinesOf(here.layout),
                  ...(movedOf(stored)
                    ? here.layout.kept.map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width, size: undefined }))
                    : []),
                ].map((line, position) => {
                  const area = reachOf(block, here);
                  const lineSize = line.size ?? here.layout.size ?? fitted.get(block.id) ?? (here.layout.reset ? (block.original?.fontSize ?? block.fontSize) : block.fontSize);
                  const size = Math.max(3, lineSize * scale);
                  const bars = (layer: "under" | "over") =>
                    barsOf(line, lineSize, layer).map((bar, barIndex) => (
                      <span
                        key={`${layer}:${barIndex}`}
                        aria-hidden="true"
                        className="absolute"
                        style={{
                          left: (bar.x - area.x) * scale,
                          top: (bar.y - area.y) * scale,
                          width: bar.width * scale,
                          height: Math.max(1, bar.height * scale),
                          backgroundColor: bar.color,
                        }}
                      />
                    ));
                  return (
                    <Fragment key={position}>
                      {bars("under")}
                      <span
                        className="absolute whitespace-pre"
                        style={{
                          left: (line.x - area.x) * scale,
                          top: (line.baseline - area.y) * scale - size,
                          lineHeight: 0,
                          wordSpacing: (line as { spread?: number }).spread ? (line as { spread?: number }).spread! * scale : undefined,
                          color: (line as { mark?: { color?: string } }).mark?.color,
                        }}
                      >
                        {/* A strut ending on the baseline. CSS line boxes round the
                            font's ascent, which would move the text off the printed line. */}
                        <i aria-hidden="true" className="inline-block align-baseline" style={{ height: size }} />
                        {ligate(line.text, joinsOf(here.font))}
                      </span>
                      {bars("over")}
                    </Fragment>
                  );
                })
              ) : typed ? (
                block.text.length > 0 ? (
                  // A block of its own, so the button doesn't centre it.
                  <span
                    className="block"
                    style={
                      block.displaySize === undefined && block.fittedSize === undefined
                        ? undefined
                        : { fontSize: Math.max(3, Math.min(block.fontSize, displaySizeOf(block), block.fittedSize ?? Infinity) * scale) }
                    }
                  >
                    {/* A strut ending on the baseline, as the laid-out lines
                        below are set: the first line's baseline is the
                        strut's foot, wherever the line box would put it. */}
                    <i aria-hidden="true" className="inline-block align-baseline" style={{ height: strutPx }} />
                    {block.text}
                  </span>
                ) : (
                  <span aria-hidden="true">&nbsp;</span>
                )
              ) : (
                <span className="sr-only">{block.text}</span>
              )}
            </button>
          );
        })}
        {editBlock && editFont ? (
          <textarea
            // A fresh editor per block, so its text and caret start clean.
            key={editBlock.id}
            aria-label="Edit text on the page. Escape puts the original words back."
            title="Editing in place on the page. Click away to keep, Escape to put the original words back."
            value={editBlock.text}
            autoFocus
            spellCheck={false}
            // The words on the page are the hotspot's, set by their
            // baselines; this box only takes the typing and shows the
            // caret, its own letters transparent so nothing is drawn twice
            // in two different places.
            className="page-editor thin-scrollbar absolute z-10 cursor-text resize-none overflow-y-auto bg-transparent p-0 outline-none"
            style={{
              left: editLeft * scale,
              top: (editFirst - (editSize * (editBlock.lineHeight + editMetrics.ascent - editMetrics.descent)) / 2) * scale,
              width: Math.max(24, editWidth * scale),
              height: Math.max(18, editHeight * scale),
              fontSize: Math.max(3, editSize * scale),
              lineHeight: editBlock.lineHeight,
              letterSpacing: editBlock.letterSpacing ? `${editBlock.letterSpacing}em` : undefined,
              fontFamily: editFont.css,
              fontWeight: editFont.weight,
              fontStyle: editFont.italic ? "italic" : "normal",
              textAlign: editBlock.align,
              color: "transparent",
              caretColor: editBlock.color,
            }}
            onChange={(event) => onUpdateText?.(editBlock.id, event.target.value)}
            onFocus={(event) => {
              // The word double-clicked, where one was found; the whole
              // block otherwise.
              const range = pendingRange.current;
              pendingRange.current = null;
              if (range) event.currentTarget.setSelectionRange(range.start, range.end);
              else event.currentTarget.select();
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                onUpdateText?.(editBlock.id, editOrigin.current);
                event.currentTarget.blur();
              }
              event.stopPropagation();
            }}
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onBlur={endEdit}
          />
        ) : null}
      </div>
    </div>
  );
}

/** No page, so nothing to set: what `useRetyped` is given where it isn't wanted. */
const EMPTY_PAGE: PageState = { id: "", sourcePageIndex: null, width: 1, height: 1, background: "#ffffff", blocks: [] };

