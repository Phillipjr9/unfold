"use client";

import { clamp, cleanFontName, newId, resolveFontKey } from "@/lib/format";
import type {
  BlockAlign,
  BlockStyle,
  FontKey,
  PageState,
  TextBlock,
} from "@/lib/types";
import { MAX_PAGES } from "@/lib/types";

type PdfJs = typeof import("pdfjs-dist");

type ViewportLike = {
  width: number;
  height: number;
  scale: number;
  transform: number[];
};

type PdfPageLike = {
  getViewport(params: { scale: number }): ViewportLike;
  getTextContent(): Promise<unknown>;
  render(params: { canvas: HTMLCanvasElement; viewport: ViewportLike }): {
    promise: Promise<void>;
  };
  cleanup(): void;
};

type PdfDocumentLike = {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPageLike>;
  cleanup?: () => void;
};

type OpenedDocument = {
  document: PdfDocumentLike;
  destroy: () => Promise<void>;
};

type TextItemLike = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
};

type TextContentLike = {
  items: unknown[];
  styles?: Record<string, { fontFamily?: string }>;
};

type RawLine = {
  raw: string;
  x: number;
  y: number;
  height: number;
  fontSize: number;
  fontFamily: FontKey;
  fontName?: string;
  bold: boolean;
  italic: boolean;
  align: BlockAlign;
  endX: number;
  cy: number;
};

type ParagraphDraft = {
  lines: RawLine[];
  align: BlockAlign;
};

export type AnalyzedPdf = {
  pages: PageState[];
  images: Record<number, string>;
};

const RENDER_SCALE = 2;
const MAX_RENDER_EDGE = 3200;
const WHITE = "#ffffff";
const FALLBACK_INK = "#17211c";
const BULLET_START = /^\s*(?:[•▪◦‣·●○]|[-–—]\s|\d{1,2}[.)]\s)/;
const PAGE_NUMBER_ONLY = /^(?:page\s*)?\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?$/i;

let pdfjsPromise: Promise<PdfJs> | null = null;

async function loadPdfjs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist")
      .then((pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        return pdfjs;
      })
      .catch((error: unknown) => {
        pdfjsPromise = null;
        throw error;
      });
  }
  return pdfjsPromise;
}

function friendlyPdfError(error: unknown): Error {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  if (name === "PasswordException") {
    return new Error(
      "This PDF is password-protected. Remove the password and import it again.",
    );
  }
  if (name === "InvalidPDFException") {
    return new Error("That file doesn’t look like a valid PDF.");
  }
  return error instanceof Error ? error : new Error("The PDF couldn’t be opened.");
}

async function openDocument(
  pdfjs: PdfJs,
  data: ArrayBuffer,
): Promise<OpenedDocument> {
  const loadingTask = pdfjs.getDocument({
    // pdf.js transfers its input buffer to its worker, so always hand it a copy.
    data: new Uint8Array(data.slice(0)),
    disableWorkerRendering: true,
  });

  try {
    const pdf = await loadingTask.promise;
    return {
      document: pdf as unknown as PdfDocumentLike,
      // In pdf.js 6 the loading task owns the worker; the document proxy has no
      // destroy(). Fall back a few levels so this keeps working across versions.
      destroy: async () => {
        const task = loadingTask as unknown as { destroy?: () => Promise<void> };
        if (typeof task.destroy === "function") {
          await task.destroy();
          return;
        }
        const proxy = pdf as unknown as {
          destroy?: () => Promise<void>;
          cleanup?: () => void;
        };
        if (typeof proxy.destroy === "function") {
          await proxy.destroy();
          return;
        }
        proxy.cleanup?.();
      },
    };
  } catch (error) {
    throw friendlyPdfError(error);
  }
}

function renderScaleFor(viewport: ViewportLike): number {
  return clamp(
    MAX_RENDER_EDGE / Math.max(viewport.width, viewport.height, 1),
    0.35,
    RENDER_SCALE,
  );
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function renderPageCanvas(
  page: PdfPageLike,
  viewport: ViewportLike,
): Promise<{ canvas: HTMLCanvasElement; renderViewport: ViewportLike }> {
  const renderViewport = page.getViewport({ scale: renderScaleFor(viewport) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(renderViewport.width));
  canvas.height = Math.max(1, Math.ceil(renderViewport.height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Your browser couldn’t create a canvas to draw this PDF.");
  }
  context.save();
  context.fillStyle = WHITE;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.restore();
  await page.render({ canvas, viewport: renderViewport }).promise;
  return { canvas, renderViewport };
}

function inferFamily(fontFamily: string, fontName?: string): FontKey {
  return resolveFontKey(fontFamily, fontName);
}

function inferStyle(
  fontFamily: string,
  fontName: string,
): { bold: boolean; italic: boolean } {
  const descriptor = `${fontFamily} ${fontName}`.toLowerCase();
  return {
    bold: /bold|black|heavy|semibold|semi-bold|demi|extrabold|ultrabold/.test(descriptor),
    italic: /italic|oblique/.test(descriptor),
  };
}

function detectAlign(line: RawLine, pageWidth: number): BlockAlign {
  const center = line.x + (line.endX - line.x) / 2;
  const nearCenter = Math.abs(center - pageWidth / 2) < pageWidth * 0.035;
  const narrowEnough = line.endX - line.x < pageWidth * 0.8;
  const insetFromEdge = line.x > pageWidth * 0.12;
  if (nearCenter && narrowEnough && insetFromEdge) return "center";
  return "left";
}

function buildLines(
  pdfjs: PdfJs,
  textContent: TextContentLike,
  viewport: ViewportLike,
): RawLine[] {
  const rawLines: RawLine[] = [];

  for (const entry of textContent.items) {
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as Partial<TextItemLike>;
    if (
      typeof item.str !== "string" ||
      !Array.isArray(item.transform) ||
      item.transform.length < 6
    ) {
      continue;
    }
    if (item.str.replace(/\s/g, "").length === 0) continue;

    const style = textContent.styles?.[item.fontName ?? ""] ?? {};
    const fontFamily = style.fontFamily ?? "";
    const tx = pdfjs.Util.transform(viewport.transform, item.transform) as number[];
    const fontSize =
      Math.hypot(Number(tx[2]) || 0, Number(tx[3]) || 0) ||
      Number(item.height) ||
      11;
    if (!Number.isFinite(fontSize) || fontSize <= 0.5) continue;

    const family = inferFamily(fontFamily, item.fontName);
    const originalFontName = cleanFontName(fontFamily || item.fontName || "");
    const { bold, italic } = inferStyle(fontFamily, item.fontName ?? "");
    const x = clamp(Number(tx[4]) || 0, -80, viewport.width + 80);
    const baseline = Number(tx[5]) || 0;
    const y = clamp(baseline - fontSize, 0, Math.max(0, viewport.height - fontSize * 0.5));
    const width = Math.max(1.5, Number(item.width ?? 0) * viewport.scale);
    const cy = y + fontSize / 2;
    const text = item.str.replace(/\u00a0/g, " ");

    let targetIndex = -1;
    for (let index = rawLines.length - 1; index >= 0; index -= 1) {
      const line = rawLines[index];
      if (Math.abs(cy - line.cy) > Math.max(1.2, Math.min(fontSize, line.fontSize) * 0.35)) {
        continue;
      }
      if (line.fontFamily !== family || line.bold !== bold || line.italic !== italic) {
        continue;
      }
      if (Math.abs(line.fontSize - fontSize) > Math.max(0.8, fontSize * 0.14)) {
        continue;
      }
      const gap = x - line.endX;
      if (gap < -fontSize * 0.7 || gap > fontSize * 2.4) continue;
      targetIndex = index;
      break;
    }

    if (targetIndex >= 0) {
      const line = rawLines[targetIndex];
      const gap = x - line.endX;
      const needsSpace =
        gap > Math.max(0.9, fontSize * 0.12) &&
        !/\s$/.test(line.raw) &&
        !/^\s/.test(text);
      line.raw = `${line.raw}${needsSpace ? " " : ""}${text}`;
      line.endX = Math.max(line.endX, x + width);
      line.y = Math.min(line.y, y);
      line.height = Math.max(line.height, fontSize);
      line.cy = line.y + line.height / 2;
    } else {
      rawLines.push({
        raw: text,
        x,
        y,
        height: fontSize,
        fontSize,
        fontFamily: family,
        fontName: originalFontName || undefined,
        bold,
        italic,
        align: "left",
        endX: x + width,
        cy,
      });
    }
  }

  return rawLines
    .map((line) => {
      const cleaned = line.raw.replace(/[ \t]{2,}/g, " ").trim();
      const width = Math.max(2, line.endX - line.x);
      const next: RawLine = { ...line, raw: cleaned, height: line.height };
      return { ...next, align: detectAlign({ ...next, endX: line.x + width }, viewport.width) };
    })
    .filter((line) => line.raw.length > 0);
}

function weightedMedianSize(lines: RawLine[]): number {
  const entries = lines
    .map((line) => ({ value: line.fontSize, weight: Math.max(1, line.raw.length) }))
    .sort((a, b) => a.value - b.value);
  if (entries.length === 0) return 11;
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let running = 0;
  for (const entry of entries) {
    running += entry.weight;
    if (running >= total / 2) return entry.value;
  }
  return entries[entries.length - 1].value;
}

function canJoinParagraph(
  draft: ParagraphDraft,
  line: RawLine,
  bodySize: number,
): boolean {
  const last = draft.lines[draft.lines.length - 1];
  if (!last) return false;
  if (line.align !== last.align) return false;
  if (
    line.fontFamily !== last.fontFamily ||
    line.bold !== last.bold ||
    line.italic !== last.italic
  ) {
    return false;
  }

  const size = last.fontSize;
  if (Math.abs(line.fontSize - size) > Math.max(0.7, size * 0.09)) return false;
  if (BULLET_START.test(line.raw)) return false;
  if (PAGE_NUMBER_ONLY.test(last.raw) || PAGE_NUMBER_ONLY.test(line.raw)) return false;

  const gap = line.y - (last.y + last.height);
  if (gap < -size * 0.35) return false;

  const heading = size > bodySize * 1.18;
  const maxGap = heading ? size * 0.45 : size * 0.62;
  if (gap > maxGap) return false;

  if (line.align === "center") {
    const lastCenter = last.x + (last.endX - last.x) / 2;
    const lineCenter = line.x + (line.endX - line.x) / 2;
    return Math.abs(lineCenter - lastCenter) <= Math.max(5, size * 1.1);
  }

  const tolerance = Math.max(3, size * (heading ? 3 : 1.2));
  return Math.abs(line.x - last.x) <= tolerance;
}

function groupParagraphs(lines: RawLine[], bodySize: number): ParagraphDraft[] {
  const drafts: ParagraphDraft[] = [];
  for (const line of lines) {
    const previous = drafts[drafts.length - 1];
    if (previous && canJoinParagraph(previous, line, bodySize)) {
      previous.lines.push(line);
    } else {
      drafts.push({ lines: [line], align: line.align });
    }
  }
  return drafts;
}

function joinParagraphLines(lines: RawLine[]): string {
  let text = "";
  for (const line of lines) {
    const piece = line.raw.trim();
    if (!piece) continue;
    if (!text) {
      text = piece;
      continue;
    }
    if (/[-‐‑]$/.test(text) && /^[a-zà-ÿ]/.test(piece)) {
      text = `${text.slice(0, -1)}${piece}`;
    } else {
      text = `${text} ${piece}`;
    }
  }
  return text.replace(/\s+/g, " ").trim();
}

type Rgb = { r: number; g: number; b: number };

function toHex(color: Rgb): string {
  const part = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, "0");
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
}

function luminance(color: Rgb): number {
  return (0.299 * color.r + 0.587 * color.g + 0.114 * color.b) / 255;
}

function colorDistance(a: Rgb, b: Rgb): number {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

function readPixel(
  pixels: Uint8ClampedArray,
  canvasWidth: number,
  x: number,
  y: number,
): Rgb {
  const index = (y * canvasWidth + x) * 4;
  return { r: pixels[index], g: pixels[index + 1], b: pixels[index + 2] };
}

function modeColor(samples: Rgb[]): Rgb {
  const buckets = new Map<number, { total: Rgb; count: number }>();
  for (const sample of samples) {
    const key =
      ((sample.r >> 4) << 8) | ((sample.g >> 4) << 4) | (sample.b >> 4);
    const current = buckets.get(key) ?? { total: { r: 0, g: 0, b: 0 }, count: 0 };
    current.total.r += sample.r;
    current.total.g += sample.g;
    current.total.b += sample.b;
    current.count += 1;
    buckets.set(key, current);
  }
  let best = { total: { r: 255, g: 255, b: 255 }, count: 1 };
  for (const bucket of buckets.values()) {
    if (bucket.count > best.count) best = bucket;
  }
  return {
    r: best.total.r / best.count,
    g: best.total.g / best.count,
    b: best.total.b / best.count,
  };
}

function sampleBlockColors(
  pixels: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  box: { x: number; y: number; width: number; height: number },
  scale: number,
): { color: string; background: string } {
  const x1 = clamp(Math.floor(box.x * scale), 0, canvasWidth - 1);
  const x2 = clamp(Math.ceil((box.x + box.width) * scale), x1 + 1, canvasWidth - 1);
  const y1 = clamp(Math.floor(box.y * scale), 0, canvasHeight - 1);
  const y2 = clamp(Math.ceil((box.y + box.height) * scale), y1 + 1, canvasHeight - 1);
  const pad = Math.max(1, Math.round(scale * 0.8));
  const left = clamp(x1 + pad, 0, canvasWidth - 1);
  const right = clamp(x2 - pad, left, canvasWidth - 1);
  const top = clamp(y1 + pad, 0, canvasHeight - 1);
  const bottom = clamp(y2 - pad, top, canvasHeight - 1);

  const columns = 14;
  const rows = 9;
  const samples: Rgb[] = [];
  const border: Rgb[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = left + Math.round(((right - left) * column) / (columns - 1));
      const y = top + Math.round(((bottom - top) * row) / (rows - 1));
      const sample = readPixel(pixels, canvasWidth, x, y);
      samples.push(sample);
      if (column === 0 || column === columns - 1 || row === 0 || row === rows - 1) {
        border.push(sample);
      }
    }
  }

  const background = modeColor(border.length >= 8 ? border : samples);
  let maxDistance = 0;
  for (const sample of samples) {
    maxDistance = Math.max(maxDistance, colorDistance(sample, background));
  }
  const fallbackInk: Rgb =
    luminance(background) > 0.56
      ? { r: 23, g: 33, b: 28 }
      : { r: 255, g: 255, b: 255 };
  if (maxDistance < 34) {
    return { color: toHex(fallbackInk), background: toHex(background) };
  }

  const strong = samples.filter(
    (sample) => colorDistance(sample, background) >= maxDistance * 0.7,
  );
  const average = strong.reduce(
    (sum, sample) => ({
      r: sum.r + sample.r / strong.length,
      g: sum.g + sample.g / strong.length,
      b: sum.b + sample.b / strong.length,
    }),
    { r: 0, g: 0, b: 0 },
  );
  if (colorDistance(average, background) < 28) {
    return { color: toHex(fallbackInk), background: toHex(background) };
  }
  return { color: toHex(average), background: toHex(background) };
}

function blocksFromParagraphs(
  drafts: ParagraphDraft[],
  pageWidth: number,
  pixels: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  renderScale: number,
): TextBlock[] {
  void pageWidth;
  const blocks: TextBlock[] = [];

  for (const draft of drafts) {
    const lines = draft.lines;
    const first = lines[0];
    const last = lines[lines.length - 1];
    if (!first || !last) continue;

    const text = joinParagraphLines(lines);
    if (!text) continue;

    const left = Math.min(...lines.map((line) => line.x));
    const right = Math.max(...lines.map((line) => line.x + (line.endX - line.x)));
    const top = Math.min(...lines.map((line) => line.y));
    const bottom = Math.max(...lines.map((line) => line.y + line.height));
    const width = Math.max(4, right - left);
    const height = Math.max(4, bottom - top);
    const lineHeight =
      lines.length > 1
        ? clamp((last.y - first.y) / ((lines.length - 1) * first.fontSize), 1.0, 2.25)
        : 1.2;

    const style: BlockStyle = {
      fontSize: Math.round(first.fontSize * 100) / 100,
      fontFamily: first.fontFamily,
      fontName: first.fontName,
      bold: first.bold,
      italic: first.italic,
      color: FALLBACK_INK,
      align: draft.align,
      lineHeight: Math.round(lineHeight * 100) / 100,
    };
    const colors = sampleBlockColors(
      pixels,
      canvasWidth,
      canvasHeight,
      { x: left, y: top, width, height },
      renderScale,
    );

    blocks.push({
      id: newId("blk"),
      text,
      originalText: text,
      x: Math.round(left * 100) / 100,
      y: Math.round(top * 100) / 100,
      width: Math.round(width * 100) / 100,
      height: Math.round(height * 100) / 100,
      background: colors.background,
      isNew: false,
      edited: false,
      original: { ...style, color: colors.color },
      ...style,
      color: colors.color,
    });
  }

  return blocks;
}

async function analyzePage(
  pdfjs: PdfJs,
  page: PdfPageLike,
): Promise<{ width: number; height: number; blocks: TextBlock[]; image: string }> {
  const viewport = page.getViewport({ scale: 1 });
  const { canvas, renderViewport } = await renderPageCanvas(page, viewport);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The PDF page couldn’t be read.");

  const textContent = (await page.getTextContent()) as unknown as TextContentLike;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const lines = buildLines(pdfjs, textContent, viewport);
  const bodyLines = lines.filter(
    (line) => line.align === "left" && line.raw.length >= 25,
  );
  const bodySize = weightedMedianSize(bodyLines.length > 0 ? bodyLines : lines);
  const drafts = groupParagraphs(lines, bodySize);
  const renderScale = renderScaleFor(viewport);
  const blocks = blocksFromParagraphs(
    drafts,
    viewport.width,
    pixels,
    canvas.width,
    canvas.height,
    renderScale,
  );

  const image = canvas.toDataURL("image/jpeg", 0.9);
  return {
    width: Math.round(viewport.width * 100) / 100,
    height: Math.round(viewport.height * 100) / 100,
    blocks,
    image,
  };
}

export async function analyzePdf(
  data: ArrayBuffer,
  onProgress?: (percent: number, label: string) => void,
): Promise<AnalyzedPdf> {
  const pdfjs = await loadPdfjs();
  const opened = await openDocument(pdfjs, data);
  const document = opened.document;

  try {
    const total = document.numPages;
    if (total < 1) throw new Error("This PDF doesn’t contain any pages.");
    if (total > MAX_PAGES) {
      throw new Error(
        `This PDF has ${total} pages. Unfold handles up to ${MAX_PAGES} pages per file.`,
      );
    }

    const pages: PageState[] = [];
    const images: Record<number, string> = {};

    for (let index = 0; index < total; index += 1) {
      onProgress?.(
        Math.round((index / total) * 96) + 2,
        `Reading page ${index + 1} of ${total}…`,
      );
      const page = await document.getPage(index + 1);
      const analyzed = await analyzePage(pdfjs, page);
      pages.push({
        id: newId("page"),
        sourcePageIndex: index,
        width: analyzed.width,
        height: analyzed.height,
        background: WHITE,
        blocks: analyzed.blocks,
      });
      images[index] = analyzed.image;
      page.cleanup();
      await yieldToBrowser();
    }

    onProgress?.(100, "Wrapping this into your workspace…");
    return { pages, images };
  } finally {
    // Cleanup must never mask the real result of the import.
    try {
      await opened.destroy();
    } catch {
      // A worker that has already stopped is fine to ignore.
    }
  }
}

/**
 * Re-render selected original pages as JPEG data URLs. Used when a saved
 * workspace document is reopened; the editable page state lives in Postgres,
 * while page pixels are regenerated from the stored PDF on demand.
 */
export async function renderPdfPages(
  data: ArrayBuffer,
  pageIndices: number[],
  onProgress?: (percent: number, label: string) => void,
): Promise<Record<number, string>> {
  const pdfjs = await loadPdfjs();
  const opened = await openDocument(pdfjs, data);
  const document = opened.document;

  try {
    const unique = [...new Set(pageIndices)]
      .filter(
        (index) =>
          Number.isInteger(index) && index >= 0 && index < document.numPages,
      )
      .sort((a, b) => a - b);
    const images: Record<number, string> = {};

    for (let position = 0; position < unique.length; position += 1) {
      const index = unique[position];
      onProgress?.(
        Math.round((position / Math.max(1, unique.length)) * 100),
        `Reopening page ${position + 1} of ${unique.length}…`,
      );
      const page = await document.getPage(index + 1);
      const viewport = page.getViewport({ scale: 1 });
      const { canvas } = await renderPageCanvas(page, viewport);
      images[index] = canvas.toDataURL("image/jpeg", 0.9);
      page.cleanup();
      await yieldToBrowser();
    }

    onProgress?.(100, "Ready");
    return images;
  } finally {
    try {
      await opened.destroy();
    } catch {
      // Nothing useful to do if the worker has already been released.
    }
  }
}
