"use client";

import { clamp, newId, resolveFontKey, resolveFontRequest } from "@/lib/format";
import { FontCollector, registerDocumentFonts, type DocumentFont } from "@/lib/fonts/document";
import { settleColumns } from "@/lib/fonts/layout";
import { libraryCssName, libraryFamily } from "@/lib/fonts/library";
import { ligate } from "@/lib/fonts/ligatures";
import { joinsOf, resolveFont } from "@/lib/fonts/resolve";
import { readPicture } from "@/lib/image/import";
import { createOcrWorker } from "@/lib/image/ocr";
import { readBlockStyle, type StyleReading } from "@/lib/image/stylefit";
import { markSignatureBlocks } from "@/lib/signature";
import { rulesOn } from "@/lib/pdf/marks";
import {
  groupParagraphs,
  isIndented,
  isFigure,
  joinParagraphLines,
  weightedMedianSize,
  type ParagraphDraft,
  type Piece,
  type RawLine,
} from "@/lib/pdf/paragraphs";
import type {
  BlockAlign,
  BlockStyle,
  PageState,
  TextBlock,
  TextLine,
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
  getOperatorList(): Promise<OperatorList>;
  render(params: { canvas: HTMLCanvasElement; viewport: ViewportLike; background?: string }): {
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

export type AnalyzedPdf = {
  pages: PageState[];
  images: Record<number, string>;
  /** The fonts the PDF uses, registered and ready to type with. */
  fonts: DocumentFont[];
  /** Pages with no text layer that were read as pictures. */
  scannedPages: number;
  /** Such pages that couldn't be read: past the limit, or recognition failed. */
  unreadScans: number;
};

/** Reading a scanned page takes a few seconds, so only so many are read. */
const MAX_SCANNED_PAGES = 20;

const RENDER_SCALE = 2;
const MAX_RENDER_EDGE = 3200;
const WHITE = "#ffffff";
const FALLBACK_INK = "#17211c";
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

let systemFonts: Promise<boolean> | undefined;

/**
 * For a Times or Courier that a PDF names but doesn't carry, pdf.js uses the
 * device's copy, and misplaces the letters when there is none (Android, most
 * Linux). Only then should it use the stand-ins in /vendor/pdfjs instead.
 */
function hasSystemFonts(): Promise<boolean> {
  systemFonts ??= Promise.all(
    ["Times New Roman", "Courier New"].map((name) => new FontFace("unfold-probe", `local("${name}")`).load()),
  ).then(
    () => true,
    () => false,
  );
  return systemFonts;
}

/**
 * With its stand-ins in use, pdf.js can't say which fonts the file held, so
 * read that from the file. Null when pdf.js's own report can be trusted.
 */
async function carriedFonts(data: ArrayBuffer): Promise<Set<string> | null> {
  if (await hasSystemFonts()) return null;
  try {
    const { PDFDict, PDFDocument, PDFName } = await import("pdf-lib");
    const pdf = await PDFDocument.load(data.slice(0), { ignoreEncryption: true, updateMetadata: false });
    const names = new Set<string>();
    const add = (name: unknown) => {
      if (name instanceof PDFName) names.add(name.decodeText());
    };
    const holdsFile = (dict: unknown) =>
      dict instanceof PDFDict && ["FontFile", "FontFile2", "FontFile3"].some((key) => dict.has(PDFName.of(key)));
    for (const [, object] of pdf.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFDict)) continue;
      const descriptor = object.lookup(PDFName.of("FontDescriptor"));
      if (holdsFile(object)) add(object.lookup(PDFName.of("FontName")));
      else if (descriptor instanceof PDFDict && holdsFile(descriptor)) {
        add(object.lookup(PDFName.of("BaseFont")));
        add(descriptor.lookup(PDFName.of("FontName")));
      }
    }
    return names;
  } catch {
    return null; // a file pdf-lib can't parse
  }
}

/**
 * The font files of some fonts, as the PDF holds them: pdf.js rewrites them
 * and drops their own character maps.
 */
async function fontPrograms(data: ArrayBuffer, names: Set<string>): Promise<Map<string, Uint8Array>> {
  const programs = new Map<string, Uint8Array>();
  if (names.size === 0) return programs;
  try {
    const { decodePDFRawStream, PDFDict, PDFDocument, PDFName, PDFRawStream } = await import("pdf-lib");
    const pdf = await PDFDocument.load(data.slice(0), { ignoreEncryption: true, updateMetadata: false });
    const text = (name: unknown) => (name instanceof PDFName ? name.decodeText() : "");
    for (const [, object] of pdf.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFDict)) continue;
      const descriptor = object.lookup(PDFName.of("FontDescriptor"));
      if (!(descriptor instanceof PDFDict)) continue;
      const known = [text(object.lookup(PDFName.of("BaseFont"))), text(descriptor.lookup(PDFName.of("FontName")))];
      const wanted = known.filter((name) => names.has(name));
      if (wanted.length === 0) continue;
      // TrueType outlines, or OpenType; both keep their character map.
      const file = descriptor.lookup(PDFName.of("FontFile2")) ?? descriptor.lookup(PDFName.of("FontFile3"));
      if (!(file instanceof PDFRawStream)) continue;
      const bytes = decodePDFRawStream(file).decode();
      for (const name of wanted) programs.set(name, bytes);
    }
  } catch {
    // A file pdf-lib can't parse; the letters pages showed still work.
  }
  return programs;
}

async function openDocument(
  pdfjs: PdfJs,
  data: ArrayBuffer,
): Promise<OpenedDocument> {
  const loadingTask = pdfjs.getDocument({
    // pdf.js transfers its input buffer to its worker, so always hand it a copy.
    data: new Uint8Array(data.slice(0)),
    disableWorkerRendering: true,
    // Keep each font's name, glyph map and file, so edits can reuse them.
    fontExtraProperties: true,
    standardFontDataUrl: "/vendor/pdfjs/",
    useSystemFonts: await hasSystemFonts(),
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

function detectAlign(line: RawLine, pageWidth: number): BlockAlign {
  const center = line.x + (line.endX - line.x) / 2;
  const nearCenter = Math.abs(center - pageWidth / 2) < pageWidth * 0.035;
  const narrowEnough = line.endX - line.x < pageWidth * 0.8;
  const insetFromEdge = line.x > pageWidth * 0.12;
  if (nearCenter && narrowEnough && insetFromEdge) return "center";
  return "left";
}

/** A bullet or a symbol, which often comes from a different font to its line. */
function isMark(value: string): boolean {
  return value.trim().length <= 3 && !/[\p{L}\p{N}]/u.test(value);
}

/** A bullet or a list number standing by itself at the start of a line. */
const isMarker = (value: string) => isMark(value) || /^\(?(?:\d{1,2}|[a-z]|[ivx]{1,4})[.)]$/i.test(value.trim());

type OperatorList = { fnArray: number[]; argsArray: unknown[][] };

/**
 * The page's letters in the order they are drawn, and which of them follow a
 * real space. Text extraction can't tell a space from a tracked-out gap.
 */
function drawnLetters(list: OperatorList, showText: number): { text: string; spaced: Set<number> } {
  let text = "";
  const spaced = new Set<number>();
  for (const [index, fn] of list.fnArray.entries()) {
    if (fn !== showText) continue;
    for (const glyph of list.argsArray[index][0] as Array<{ unicode?: string } | number | null>) {
      if (!glyph || typeof glyph !== "object" || !glyph.unicode) continue;
      if (/\s/.test(glyph.unicode)) spaced.add(text.length);
      else text += glyph.unicode;
    }
  }
  return { text, spaced };
}

/**
 * Letter-spaced capitals come through a letter at a time, as "N E X T": put each
 * word back together. Its tracking is measured later, from its width.
 */
function untracked(value: string, drawn: ReturnType<typeof drawnLetters>): string {
  // Some files never write a space at all; theirs can't be trusted to say.
  if (drawn.spaced.size === 0 || !/^\s*(?:[\p{Lu}\p{N}&]\s+){2,}[\p{Lu}\p{N}]\s*$/u.test(value)) return value;
  const letters = value.replace(/\s/g, "");
  const at = drawn.text.indexOf(letters);
  if (at < 0) return value;
  return [...letters].map((letter, i) => (i > 0 && drawn.spaced.has(at + i) ? ` ${letter}` : letter)).join("");
}

function buildLines(
  pdfjs: PdfJs,
  textContent: TextContentLike,
  viewport: ViewportLike,
  collector: FontCollector,
  drawn: ReturnType<typeof drawnLetters>,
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

    const tx = pdfjs.Util.transform(viewport.transform, item.transform) as number[];
    const fontSize =
      Math.hypot(Number(tx[2]) || 0, Number(tx[3]) || 0) ||
      Number(item.height) ||
      11;
    if (!Number.isFinite(fontSize) || fontSize <= 0.5) continue;

    const docFont = item.fontName ? collector.keyFor(item.fontName) : undefined;
    const info = docFont ? collector.info(docFont) : null;
    const family = info
      ? resolveFontRequest(info.family).fontFamily
      : resolveFontKey(textContent.styles?.[item.fontName ?? ""]?.fontFamily);
    const fontName = info?.family;
    const bold = info?.bold ?? false;
    const italic = info?.italic ?? false;
    const x = clamp(Number(tx[4]) || 0, -80, viewport.width + 80);
    const baseline = Number(tx[5]) || 0;
    const y = clamp(baseline - fontSize, 0, Math.max(0, viewport.height - fontSize * 0.5));
    const width = Math.max(1.5, Number(item.width ?? 0) * viewport.scale);
    const cy = y + fontSize / 2;
    const text = untracked(item.str.replace(/\u00a0/g, " "), drawn);

    let targetIndex = -1;
    for (let index = rawLines.length - 1; index >= 0; index -= 1) {
      const line = rawLines[index];
      if (Math.abs(cy - line.cy) > Math.max(1.2, Math.min(fontSize, line.fontSize) * 0.35)) {
        continue;
      }
      const sameStyle = line.fontFamily === family && line.bold === bold && line.italic === italic;
      if (!sameStyle && !isMark(text) && !isMark(line.raw)) {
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
      // Words set apart from a bullet keep their place when the line is retyped.
      if (line.lead === undefined && isMarker(line.raw) && !isMarker(text) && gap > fontSize * 0.35) line.lead = x;
      // A line that so far was only a bullet takes the font of the words after it.
      if (isMark(line.raw) && !isMark(text)) {
        Object.assign(line, { fontFamily: family, fontName, docFont, bold, italic });
      }
      line.raw = `${line.raw}${needsSpace ? " " : ""}${text}`;
      line.pieces?.push({ text, width });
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
        fontName,
        docFont,
        pieces: [{ text, width }],
        bold,
        italic,
        align: "left",
        endX: x + width,
        cy,
      });
    }
  }

  const lines = rawLines
    .map((line) => {
      const cleaned = line.raw.replace(/[ \t]{2,}/g, " ").trim();
      const width = Math.max(2, line.endX - line.x);
      const next: RawLine = { ...line, raw: cleaned, height: line.height };
      return { ...next, align: detectAlign({ ...next, endX: line.x + width }, viewport.width) };
    })
    .filter((line) => line.raw.length > 0);

  // Neighbouring lines about one middle are centred, wherever on the page.
  for (const [index, line] of lines.entries()) {
    const next = lines[index + 1];
    if (!next || Math.abs(next.y - line.y - line.height) > line.fontSize * 0.7) continue;
    if (Math.abs(next.x + next.endX - line.x - line.endX) > 1.6) continue;
    if (Math.abs(next.x - line.x) <= 2 || Math.abs(next.endX - line.endX) <= 2) continue;
    line.align = next.align = "center";
  }
  // A paragraph's indented first line can sit about the middle of the page.
  for (const [index, line] of lines.entries()) {
    const next = lines[index + 1];
    if (line.align !== "center" || next?.align !== "left" || next.y - line.y > line.fontSize * 3) continue;
    if (Math.abs(next.fontSize - line.fontSize) < 0.5 && isIndented(line, next)) line.align = "left";
  }
  return lines;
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

function fromHex(color: string): Rgb {
  const value = parseInt(color.slice(1), 16);
  return { r: value >> 16, g: (value >> 8) & 255, b: value & 255 };
}

/**
 * Sampling a rendered page pales thin strokes. The fill colour the sample came
 * from, if one of `used` is.
 */
function filledWith(sampled: string, background: string, used: Iterable<string>): string | undefined {
  const ground = fromHex(background);
  const from = (color: Rgb) => [color.r - ground.r, color.g - ground.g, color.b - ground.b];
  const seen = from(fromHex(sampled));
  let best: string | undefined;
  let least = 30;
  for (const candidate of used) {
    const full = from(fromHex(candidate));
    const length = full[0] ** 2 + full[1] ** 2 + full[2] ** 2;
    if (length === 0) continue;
    // Paling leaves a colour part of the way from the background to the ink,
    // so judge how far off that line the sample lies, not how near the ink.
    const part = (seen[0] * full[0] + seen[1] * full[1] + seen[2] * full[2]) / length;
    if (part < 0.55 || part > 1.15) continue;
    const off = Math.hypot(...full.map((value, c) => seen[c] - part * value)) + Math.abs(1 - part) * 20;
    if (off < least) {
      least = off;
      best = candidate;
    }
  }
  return best;
}

/** The text a page shows, as one run of characters, and the colour each is filled with. */
type Shown = { run: string; colors: string[]; used: Set<string> };

const bare = (text: string) => text.normalize("NFKC").replace(/[\s\u00ad]+/g, "");

function shownText(list: OperatorList, ops: PdfJs["OPS"]): Shown {
  let color = "#000000";
  const saved: string[] = [];
  const shown: Shown = { run: "", colors: [], used: new Set() };
  for (const [index, fn] of list.fnArray.entries()) {
    const args = list.argsArray[index] as unknown[];
    if (fn === ops.save || fn === ops.paintFormXObjectBegin) saved.push(color);
    else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) color = saved.pop() ?? color;
    else if (fn === ops.setFillRGBColor && /^#[0-9a-f]{6}$/i.test(String(args[0]))) color = String(args[0]).toLowerCase();
    else if (fn === ops.showText) {
      shown.used.add(color);
      for (const glyph of args[0] as Array<{ unicode?: string } | number | null>) {
        if (typeof glyph !== "object" || !glyph?.unicode) continue;
        const text = bare(glyph.unicode);
        shown.run += text;
        for (let i = 0; i < text.length; i += 1) shown.colors.push(color);
      }
    }
  }
  return shown;
}

/** The colours the page draws these words in, wherever it shows them. */
function coloursOf({ run, colors }: Shown, words: string): Set<string> {
  const found = new Set<string>();
  const text = bare(words);
  if (!text) return found;
  for (let at = run.indexOf(text); at >= 0; at = run.indexOf(text, at + text.length)) {
    const tally = new Map<string, number>();
    for (const color of colors.slice(at, at + text.length)) tally.set(color, (tally.get(color) ?? 0) + 1);
    found.add([...tally].sort((a, b) => b[1] - a[1])[0][0]);
  }
  return found;
}

/** The colour each word of a printed line is filled with, where the page's text says. */
function wordColours({ run, colors }: Shown, line: string): Array<string | undefined> {
  const words = line.match(/\S+/g) ?? [];
  const text = bare(line);
  const start = text ? run.indexOf(text) : -1;
  if (start < 0) return words.map(() => undefined);
  const read = (from: number) => {
    let at = from;
    return words.map((word) => {
      const tally = new Map<string, number>();
      for (const color of colors.slice(at, (at += bare(word).length))) tally.set(color, (tally.get(color) ?? 0) + 1);
      return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0];
    });
  };
  const found = read(start);
  // The same words printed again in another colour leave no telling which is which.
  for (let at = run.indexOf(text, start + 1); at >= 0; at = run.indexOf(text, at + 1)) {
    if (read(at).some((color, i) => color !== found[i])) return words.map(() => undefined);
  }
  return found;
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

  // Dense enough that thin strokes aren't stepped over.
  const columns = clamp(right - left, 14, 160);
  const rows = clamp(bottom - top, 9, 60);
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

/**
 * Which edge a block keeps when its words change: judged from how its own lines
 * line up, or for a single line, from what it lines up with on the page.
 */
function alignmentOf(draft: ParagraphDraft, all: RawLine[], pageWidth: number): BlockAlign {
  const { lines } = draft;
  const size = lines[0].fontSize;
  if (lines.length > 1) {
    const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
    if (spread(lines.map((line) => line.x)) <= size * 0.5) return "left";
    const middles = spread(lines.map((line) => (line.x + line.endX) / 2));
    const ends = spread(lines.map((line) => line.endX));
    if (ends <= size * 0.3 && ends < middles) return "right";
    return middles <= size * 0.5 ? "center" : draft.align;
  }

  const [line] = lines;
  if (draft.align === "center" || line.x < pageWidth * 0.3) return draft.align;
  // Only a shared edge whose opposite edges differ says anything.
  let left = 0;
  let right = 0;
  // Figures of one width share both edges, and so does their heading.
  let column = false;
  for (const other of all) {
    if (other === line || Math.abs(other.cy - line.cy) < size * 0.5) continue;
    const starts = Math.abs(other.x - line.x);
    const ends = Math.abs(other.endX - line.endX);
    if (starts <= 0.8 && ends > 2) left += 1;
    if (ends <= 0.8 && starts > 2) right += 1;
    if (ends <= 0.8 && (isFigure(line.raw) || (starts <= 0.8 && isFigure(other.raw)))) column = true;
  }
  if (right > left || (left === 0 && column && line.x > pageWidth * 0.45)) return "right";
  // Alone against the right margin, as far in as the text is on the left.
  const margin = Math.min(...all.map((each) => each.x));
  return left === 0 && line.x > pageWidth * 0.5 && Math.abs(pageWidth - line.endX - margin) < 2 ? "right" : draft.align;
}

/**
 * Room a line had left for the first word of the next one. A paragraph wraps
 * because that word didn't fit; where it would have, the line was ended there.
 */
function spareAfter(line: RawLine, next: RawLine, right: number): number {
  const word = next.raw.split(" ")[0];
  const wanted = ((next.endX - next.x) * word.length) / Math.max(1, next.raw.length);
  return right - line.endX - line.fontSize * 0.25 - wanted;
}

/**
 * How a block's lines follow one another: whether its text is justified, and
 * which lines were ended on purpose, like the rows of an address or a centred
 * note. Changed words stay between those breaks; the rest reflow.
 */
function lineBreaks(lines: RawLine[], align: BlockAlign): { justified: boolean; breaks: Set<number> } {
  const right = Math.max(...lines.map((line) => line.endX));
  const inner = lines.slice(0, -1);
  const full = inner.map((line) => Math.abs(line.endX - right) < 1.5);
  const justified =
    align === "left" &&
    full.filter(Boolean).length >= 2 &&
    inner.every((line, i) => full[i] || spareAfter(line, lines[i + 1], right) > line.fontSize);

  const breaks = new Set<number>();
  for (const [i, line] of inner.entries()) {
    const next = lines[i + 1];
    const carriesOn = /^\p{Ll}/u.test(next.raw);
    if (carriesOn && /[-‐‑]$/.test(line.raw)) continue;
    const spare = spareAfter(line, next, right);
    const ended = justified
      ? !full[i]
      : align !== "left" || spare > line.fontSize * (carriesOn ? 1.5 : 0.3) || (!carriesOn && line.raw.length < 40);
    if (ended) breaks.add(i);
  }
  return { justified, breaks };
}

function blocksFromParagraphs(
  drafts: ParagraphDraft[],
  pageWidth: number,
  pixels: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  renderScale: number,
  printed: PrintedWidths,
  shown: Shown,
): TextBlock[] {
  const blocks: TextBlock[] = [];
  const all = drafts.flatMap((draft) => draft.lines);
  // How the page's paragraphs are leaded, for a line with no neighbour to show it.
  const leadings = drafts.flatMap(({ lines }) =>
    lines.length > 1
      ? [{ size: lines[0].fontSize, ratio: (lines[lines.length - 1].y - lines[0].y) / ((lines.length - 1) * lines[0].fontSize) }]
      : [],
  );
  const leadingFor = (size: number) => {
    const alike = leadings.filter((each) => Math.abs(each.size - size) < size * 0.1).map((each) => each.ratio);
    return alike.sort((a, b) => a - b)[alike.length >> 1] ?? 1.2;
  };

  for (const draft of drafts) {
    const lines = draft.lines;
    const first = lines[0];
    const last = lines[lines.length - 1];
    if (!first || !last) continue;

    const align = alignmentOf(draft, all, pageWidth);
    const { justified, breaks } = lineBreaks(lines, align);
    const text = joinParagraphLines(lines, breaks);
    if (!text) continue;

    const left = Math.min(...lines.map((line) => line.x));
    const right = Math.max(...lines.map((line) => line.x + (line.endX - line.x)));
    const top = Math.min(...lines.map((line) => line.y));
    const bottom = Math.max(...lines.map((line) => line.y + line.height));
    const width = Math.max(4, right - left);
    const height = Math.max(4, bottom - top);
    const lineHeight = clamp(
      lines.length > 1 ? (last.y - first.y) / ((lines.length - 1) * first.fontSize) : leadingFor(first.fontSize),
      1.0,
      2.25,
    );

    const style: BlockStyle = {
      fontSize: Math.round(first.fontSize * 100) / 100,
      fontFamily: first.fontFamily,
      fontName: first.fontName,
      docFont: first.docFont,
      bold: first.bold,
      italic: first.italic,
      color: FALLBACK_INK,
      align,
      lineHeight: Math.round(lineHeight * 100) / 100,
    };
    const colors = sampleBlockColors(
      pixels,
      canvasWidth,
      canvasHeight,
      { x: left, y: top, width, height },
      renderScale,
    );
    // Near-black and black pale to much the same sample, so ask what these
    // very words are filled with before looking at every colour on the page.
    const longest = lines.reduce((a, b) => (b.raw.length > a.raw.length ? b : a));
    const own = coloursOf(shown, longest.raw);
    colors.color =
      filledWith(colors.color, colors.background, own) ??
      filledWith(colors.color, colors.background, shown.used) ??
      colors.color;

    // Where some words differ, a link among them say, the block takes the
    // commonest colour and the rest are noted.
    const dyes = lines.map((line) => wordColours(shown, line.raw));
    const letters = new Map<string, number>();
    for (const [i, line] of lines.entries()) {
      for (const [at, word] of (line.raw.match(/\S+/g) ?? []).entries()) {
        const dye = dyes[i][at];
        if (dye) letters.set(dye, (letters.get(dye) ?? 0) + word.length);
      }
    }
    if (letters.size > 1) colors.color = [...letters].sort((a, b) => b[1] - a[1])[0][0];

    const id = newId("blk");
    // Justified text spreads its words, so its widths say nothing about tracking.
    if (!justified) printed.set(id, lines.flatMap((line) => line.pieces ?? []));

    blocks.push({
      id,
      text,
      originalText: text,
      x: Math.round(left * 100) / 100,
      y: Math.round(top * 100) / 100,
      width: Math.round(width * 100) / 100,
      height: Math.round(height * 100) / 100,
      background: colors.background,
      isNew: false,
      edited: false,
      justified: justified || undefined,
      lines: lines.map((line, i) => {
        const baseline = line.y + line.height;
        const rules = rulesOn(
          { pixels, width: canvasWidth, height: canvasHeight, scale: renderScale },
          { x: line.x, endX: line.endX, baseline, size: line.fontSize },
          colors.background,
        );
        const tints = dyes[i].flatMap((color, word) =>
          letters.size > 1 && color && color !== colors.color ? [{ word, color }] : [],
        );
        return {
          text: line.raw,
          x: Math.round(line.x * 100) / 100,
          baseline: Math.round(baseline * 100) / 100,
          width: Math.round((line.endX - line.x) * 100) / 100,
          lead: line.lead === undefined ? undefined : Math.round(line.lead * 100) / 100,
          rules: rules.length ? rules : undefined,
          tints: tints.length ? tints : undefined,
        };
      }),
      original: { ...style, color: colors.color },
      ...style,
      color: colors.color,
    });
  }

  return blocks;
}

type PrintedWidths = Map<string, Piece[]>;

function loadDataImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The page image couldn’t be loaded."));
    image.src = url;
  });
}

/**
 * The weight and slant each block was rendered in, where the file doesn't
 * carry its font to say so. Read off the rendered pages and set on the
 * fonts and blocks alike, so the editor, the redraw and the exports all
 * set the words as heavily, and as leaning, as they were printed. A font's
 * blocks vote together; a lone block is believed only where its own print
 * was clear.
 */
async function detectStyles(pages: PageState[], images: Record<number, string>, fonts: DocumentFont[]): Promise<void> {
  type Reading = { block: TextBlock; key?: string; weight: number; reading: StyleReading };
  const readings: Reading[] = [];
  for (const page of pages) {
    if (page.pictured || page.sourcePageIndex === null) continue;
    const url = images[page.sourcePageIndex];
    if (!url) continue;
    try {
      const image = await loadDataImage(url);
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth || image.width;
      canvas.height = image.naturalHeight || image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context || !canvas.width) continue;
      context.drawImage(image, 0, 0);
      const scale = canvas.width / page.width;
      for (const block of page.blocks) {
        if (block.ocr || block.isNew || !block.lines?.length) continue;
        const font = block.docFont ? fonts.find((each) => each.key === block.docFont) : undefined;
        if (font?.embedded) continue;
        const reading = await readBlockStyle(context, block, scale, fonts);
        if (reading.bold === undefined && reading.italic === undefined) continue;
        readings.push({ block, key: block.docFont, weight: Math.max(1, block.originalText.length), reading });
      }
    } catch {
      continue;
    }
    await yieldToBrowser();
  }
  if (!readings.length) return;
  const applyStyle = (block: TextBlock, bold?: boolean, italic?: boolean) => {
    if (bold !== undefined) {
      block.bold = bold;
      if (block.original) block.original.bold = bold;
    }
    if (italic !== undefined) {
      block.italic = italic;
      if (block.original) block.original.italic = italic;
    }
  };
  const byKey = new Map<string, Reading[]>();
  for (const reading of readings) {
    if (!reading.key) continue;
    byKey.set(reading.key, [...(byKey.get(reading.key) ?? []), reading]);
  }
  const decided = new Map<string, StyleReading>();
  for (const [key, list] of byKey) {
    const font = fonts.find((each) => each.key === key);
    if (!font) continue;
    const reading: StyleReading = {};
    for (const dim of ["bold", "italic"] as const) {
      let yes = 0;
      let no = 0;
      for (const each of list) {
        const value = each.reading[dim];
        if (value === undefined) continue;
        if (value) yes += each.weight;
        else no += each.weight;
      }
      const total = yes + no;
      if (total && Math.max(yes, no) / total >= 0.75) reading[dim] = yes >= no;
    }
    if (reading.bold === undefined && reading.italic === undefined) continue;
    decided.set(key, reading);
    if (reading.bold !== undefined) font.bold = reading.bold;
    if (reading.italic !== undefined) font.italic = reading.italic;
  }
  for (const reading of readings) {
    const fontLevel = reading.key ? decided.get(reading.key) : undefined;
    applyStyle(reading.block, fontLevel?.bold ?? reading.reading.bold, fontLevel?.italic ?? reading.reading.italic);
  }
}

/**
 * How the printed lines were spaced, so retyped text matches: the tracking of a
 * heading that was tracked out, and whether a two-line paragraph was justified.
 */
async function measureSpacing(pages: PageState[], printed: PrintedWidths, fonts: DocumentFont[]): Promise<void> {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return;
  await findKerning(context, pages, printed, fonts);
  for (const page of pages) {
    for (const block of page.blocks) {
      const pieces = printed.get(block.id);
      if (!pieces || block.ocr) continue;
      const font = resolveFont(block, block.originalText, fonts);
      if (font.origin !== "embedded" && font.origin !== "library") continue;
      const style = `${font.italic ? "italic " : ""}${font.weight} 100px`;
      const primary = font.faces[0];
      try {
        await document.fonts.load(
          `${style} ${primary.type === "library" ? `"${libraryCssName(primary.family)}"` : font.css}`,
          block.originalText,
        );
      } catch {
        continue;
      }
      context.font = `${style} ${font.css}`;

      // A run beside others on a justified line carries its stretch, not tracking.
      const space = (context.measureText(" ").width * block.fontSize) / 100;
      const [own] = block.lines ?? [];
      const stretched =
        block.lines?.length === 1 &&
        page.blocks.some((other) => {
          const line = other !== block && other.lines?.length === 1 ? other.lines[0] : undefined;
          if (!line || Math.abs(line.baseline - own.baseline) > block.fontSize * 0.2) return false;
          const gap = line.x > own.x ? line.x - own.x - own.width : own.x - line.x - line.width;
          return gap > space * 1.6 && gap < block.fontSize * 1.2;
        });
      if (stretched) continue;

      // Two lines are too few to see justification by eye; but then the first is
      // stretched past its natural width, and the last is not.
      const [first, second] = block.lines ?? [];
      if (block.align === "left" && block.lines?.length === 2 && !block.text.includes("\n") && first.text.split(" ").length > 2) {
        const stretch = (line: TextLine) => line.width / ((context.measureText(line.text).width * block.fontSize) / 100);
        if (stretch(first) > 1.015 && Math.abs(stretch(second) - 1) < 0.008) {
          block.justified = true;
          continue;
        }
      }

      let natural = 0;
      let actual = 0;
      let letters = 0;
      for (const piece of pieces) {
        natural += (context.measureText(ligate(piece.text, joinsOf(font))).width * block.fontSize) / 100;
        actual += piece.width;
        letters += [...piece.text].length - (piece.trailing ? 0 : 1);
      }
      if (natural <= 0 || letters === 0 || Math.abs(actual / natural - 1) < 0.015) continue;
      const spacing = (actual - natural) / letters / block.fontSize;
      if (spacing < -0.06 || spacing > 0.6) continue;
      const value = Math.round(spacing * 1000) / 1000;
      block.letterSpacing = value;
      if (block.original) block.original.letterSpacing = value;
    }
  }
}

/**
 * Mark the blocks whose font was set with kerning. A PDF places each letter
 * itself and rarely keeps the font's kerning table, so without this new text
 * would sit looser than the text around it.
 */
async function findKerning(
  context: CanvasRenderingContext2D,
  pages: PageState[],
  printed: PrintedWidths,
  fonts: DocumentFont[],
): Promise<void> {
  const blocks = pages.flatMap((page) => page.blocks.filter((block) => !block.ocr && block.docFont));
  /** For each font, how much better its kerned widths explain what was printed than plain ones. */
  const gains = new Map<string, number>();
  for (const block of blocks) {
    const font = fonts.find((each) => each.key === block.docFont);
    const family = libraryFamily(font?.twin ?? "");
    if (!font || !family) continue;
    const style = `${font.italic ? "italic " : ""}${font.bold ? 700 : 400} 100px "${libraryCssName(family)}"`;
    try {
      await document.fonts.load(style, block.originalText);
    } catch {
      continue;
    }
    context.font = style;
    for (const piece of printed.get(block.id) ?? []) {
      const miss = (kerning: CanvasFontKerning) => {
        context.fontKerning = kerning;
        return Math.abs((context.measureText(piece.text).width * block.fontSize) / 100 - piece.width);
      };
      const kerned = miss("normal");
      const plain = miss("none");
      // Tracked and justified text is explained by neither, and says nothing.
      if (Math.min(kerned, plain) < piece.width * 0.003) gains.set(font.key, (gains.get(font.key) ?? 0) + plain - kerned);
    }
  }
  context.fontKerning = "auto";
  for (const block of blocks) if ((gains.get(block.docFont!) ?? 0) > 0.3) block.kerned = true;
}

/** Whether there is anything on a page worth running text recognition on. */
function hasInk(pixels: Uint8ClampedArray): boolean {
  let marked = 0;
  for (let i = 0; i < pixels.length; i += 16) {
    if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 600) marked += 1;
  }
  return marked > (pixels.length / 16) * 0.001;
}

/**
 * Whether a page's text is only there to be searched: written unseen over a
 * picture of the page, as scanner software does. What shows is the picture.
 */
function textIsUnseen(list: OperatorList, ops: PdfJs["OPS"]): boolean {
  let mode = 0;
  const saved: number[] = [];
  let seen = 0;
  let unseen = 0;
  for (const [index, fn] of list.fnArray.entries()) {
    const args = list.argsArray[index] as unknown[];
    if (fn === ops.save || fn === ops.paintFormXObjectBegin) saved.push(mode);
    else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) mode = saved.pop() ?? 0;
    else if (fn === ops.setTextRenderingMode) mode = args[0] as number;
    else if (fn === ops.showText) {
      const letters = (args[0] as unknown[]).length;
      if (mode === 3) unseen += letters;
      else seen += letters;
    }
  }
  return unseen > seen * 9;
}

async function analyzePage(
  pdfjs: PdfJs,
  page: PdfPageLike,
  collector: FontCollector,
  printed: PrintedWidths,
  rereadUnseen: boolean,
): Promise<{ width: number; height: number; blocks: TextBlock[]; image: string; scanned: boolean; pictured: boolean }> {
  const viewport = page.getViewport({ scale: 1 });
  const { canvas, renderViewport } = await renderPageCanvas(page, viewport);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The PDF page couldn’t be read.");

  const operators = await page.getOperatorList();
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  // An unseen layer's fonts and positions say nothing about what is printed.
  const layered = rereadUnseen && textIsUnseen(operators, pdfjs.OPS) && hasInk(pixels);
  if (!layered) await collector.addPage(page, { setFont: pdfjs.OPS.setFont, showText: pdfjs.OPS.showText }, operators);
  const lines = layered
    ? []
    : buildLines(
        pdfjs,
        (await page.getTextContent()) as unknown as TextContentLike,
        viewport,
        collector,
        drawnLetters(operators, pdfjs.OPS.showText),
      );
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
    printed,
    shownText(operators, pdfjs.OPS),
  );
  // Tracking set by the text operator follows every letter; letters placed one by one have it only between them.
  const spaced = operators.fnArray.some((fn, i) => fn === pdfjs.OPS.setCharSpacing && Number(operators.argsArray[i][0]) !== 0);
  if (spaced) for (const block of blocks) for (const piece of printed.get(block.id) ?? []) piece.trailing = true;

  const image = canvas.toDataURL("image/jpeg", 0.9);
  return {
    width: Math.round(viewport.width * 100) / 100,
    height: Math.round(viewport.height * 100) / 100,
    blocks,
    image,
    scanned: lines.length === 0 && hasInk(pixels),
    // Words under the picture are not seen in the page's image: the page is drawn again, as a picture is, where they change.
    pictured: layered,
  };
}

/** A scanned page at a resolution fit for recognition and export, or more. */
async function drawScan(page: PdfPageLike, edge = 3000, most = 3): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale: 1 });
  const scale = clamp(edge / Math.max(viewport.width, viewport.height), 1, most);
  const renderViewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(renderViewport.width);
  canvas.height = Math.ceil(renderViewport.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Your browser couldn’t create a canvas to draw this PDF.");
  context.fillStyle = WHITE;
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport: renderViewport }).promise;
  return canvas;
}

async function readScannedPage(
  page: PdfPageLike,
  worker: Awaited<ReturnType<typeof createOcrWorker>>,
  onProgress: (fraction: number, label: string) => void,
): Promise<TextBlock[]> {
  const canvas = await drawScan(page);
  const blocks = await readPicture(worker, canvas, page.getViewport({ scale: 1 }).width / canvas.width, onProgress);
  return blocks.slice(0, 400);
}

export async function renderScanPage(
  data: ArrayBuffer,
  pageIndex: number,
  edge?: number,
  most?: number,
): Promise<HTMLCanvasElement> {
  const pdfjs = await loadPdfjs();
  const opened = await openDocument(pdfjs, data);
  try {
    return await drawScan(await opened.document.getPage(pageIndex + 1), edge, most);
  } finally {
    await opened.destroy().catch(() => undefined);
  }
}

export async function analyzePdf(
  data: ArrayBuffer,
  onProgress?: (percent: number, label: string) => void,
  {
    /** Pass false when only the pages are needed, not the words on scans. */
    readScans = true,
    /** Read a searchable scan from its picture, to set new words like the printed ones. */
    rereadUnseen = false,
  }: { readScans?: boolean; rereadUnseen?: boolean } = {},
): Promise<AnalyzedPdf> {
  const pdfjs = await loadPdfjs();
  const opened = await openDocument(pdfjs, data);
  const document = opened.document;
  let worker: Awaited<ReturnType<typeof createOcrWorker>> | null = null;

  try {
    const total = document.numPages;
    if (total < 1) throw new Error("This PDF doesn’t contain any pages.");
    if (total > MAX_PAGES) {
      throw new Error(
        `This PDF has ${total} pages. DocUnfold handles up to ${MAX_PAGES} pages per file.`,
      );
    }

    const pages: PageState[] = [];
    const images: Record<number, string> = {};
    const collector = new FontCollector(await carriedFonts(data));
    const printed: PrintedWidths = new Map();
    const scans: number[] = [];

    for (let index = 0; index < total; index += 1) {
      onProgress?.(
        Math.round((index / total) * 60) + 2,
        `Reading page ${index + 1} of ${total}…`,
      );
      const page = await document.getPage(index + 1);
      const analyzed = await analyzePage(pdfjs, page, collector, printed, rereadUnseen);
      pages.push({
        id: newId("page"),
        sourcePageIndex: index,
        width: analyzed.width,
        height: analyzed.height,
        background: WHITE,
        blocks: analyzed.blocks,
        ...(analyzed.pictured ? { pictured: true } : {}),
      });
      images[index] = analyzed.image;
      if (analyzed.scanned) scans.push(index);
      page.cleanup();
      await yieldToBrowser();
    }

    // Pages that are pictures of text have to be read.
    const wanted = readScans ? scans.slice(0, MAX_SCANNED_PAGES) : [];
    let scannedPages = 0;
    let unreadScans = scans.length - wanted.length;
    for (const [position, index] of wanted.entries()) {
      const label = `Page ${index + 1} is a scan`;
      const step = (fraction: number, detail: string) =>
        onProgress?.(62 + Math.round(((position + fraction) / wanted.length) * 32), `${label}. ${detail}`);
      try {
        step(0, "Starting text recognition…");
        worker ??= await createOcrWorker();
        const page = await document.getPage(index + 1);
        pages[index].blocks = await readScannedPage(page, worker, step);
        if (pages[index].blocks.length > 0) scannedPages += 1;
        page.cleanup();
      } catch (error) {
        console.error("[docunfold] reading a scanned page failed", error);
        unreadScans += wanted.length - position;
        break; // the document still opens; its scans just aren't editable
      }
    }

    onProgress?.(96, "Preparing the fonts…");
    const fonts = await registerDocumentFonts(collector.finish(await fontPrograms(data, collector.unnamed())));
    await detectStyles(pages, images, fonts);
    await measureSpacing(pages, printed, fonts);
    pages.forEach(settleColumns);
    markSignatureBlocks(pages);

    onProgress?.(100, "Wrapping this into your workspace…");
    return { pages, images, fonts, scannedPages, unreadScans };
  } finally {
    await worker?.terminate();
    // Cleanup must never mask the real result of the import.
    try {
      await opened.destroy();
    } catch {
      // A worker that has already stopped is fine to ignore.
    }
  }
}

/** The first `limit` pages as JPEGs whose longer side is `edge` pixels. */
export async function drawPageImages(data: ArrayBuffer, limit: number, edge: number): Promise<{ images: Blob[]; pages: number }> {
  const pdfjs = await loadPdfjs();
  const opened = await openDocument(pdfjs, data);
  try {
    const images: Blob[] = [];
    const pages = opened.document.numPages;
    for (let number = 1; number <= Math.min(pages, limit); number += 1) {
      const page = await opened.document.getPage(number);
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: edge / Math.max(width, height, 1) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      await page.render({ canvas, viewport }).promise;
      const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!image) throw new Error("Your browser couldn’t draw that page.");
      images.push(image);
      page.cleanup();
      await yieldToBrowser();
    }
    return { images, pages };
  } finally {
    await opened.destroy().catch(() => undefined);
  }
}

/** Draws a PDF's first page at `scale` pixels per point, on `background`. */
export async function drawFirstPage(data: ArrayBuffer, scale: number, background: string): Promise<HTMLCanvasElement> {
  const pdfjs = await loadPdfjs();
  const opened = await openDocument(pdfjs, data);
  try {
    const page = await opened.document.getPage(1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    // pdf.js would ask for an opaque canvas, and whoever asks first decides.
    canvas.getContext("2d");
    await page.render({ canvas, viewport, background }).promise;
    return canvas;
  } finally {
    await opened.destroy().catch(() => undefined);
  }
}

/**
 * Re-render selected original pages as JPEG data URLs and read their fonts.
 * Used when a saved workspace document is reopened; the editable page state
 * lives in Postgres, while pixels and fonts come from the stored PDF.
 */
export async function renderPdfPages(
  data: ArrayBuffer,
  pageIndices: number[],
  onProgress?: (percent: number, label: string) => void,
): Promise<{ images: Record<number, string>; fonts: DocumentFont[] }> {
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
    const collector = new FontCollector(await carriedFonts(data));

    for (let position = 0; position < unique.length; position += 1) {
      const index = unique[position];
      onProgress?.(
        Math.round((position / Math.max(1, unique.length)) * 100),
        `Reopening page ${position + 1} of ${unique.length}…`,
      );
      const page = await document.getPage(index + 1);
      const viewport = page.getViewport({ scale: 1 });
      const { canvas } = await renderPageCanvas(page, viewport);
      await collector.addPage(page, { setFont: pdfjs.OPS.setFont, showText: pdfjs.OPS.showText });
      images[index] = canvas.toDataURL("image/jpeg", 0.9);
      page.cleanup();
      await yieldToBrowser();
    }

    const fonts = await registerDocumentFonts(collector.finish(await fontPrograms(data, collector.unnamed())));
    onProgress?.(100, "Ready");
    return { images, fonts };
  } finally {
    try {
      await opened.destroy();
    } catch {
      // Nothing useful to do if the worker has already been released.
    }
  }
}

/**
 * Draws each page in turn and hands it to `visit`, so a long PDF is never all in
 * memory at once. Returning false from `visit` stops early.
 */
export async function forEachPdfPage(
  data: ArrayBuffer,
  visit: (canvas: HTMLCanvasElement, pageIndex: number, pageCount: number) => Promise<boolean | void>,
): Promise<void> {
  const pdfjs = await loadPdfjs();
  const opened = await openDocument(pdfjs, data);
  try {
    const { numPages } = opened.document;
    for (let index = 0; index < numPages; index += 1) {
      const page = await opened.document.getPage(index + 1);
      const { canvas } = await renderPageCanvas(page, page.getViewport({ scale: 1 }));
      const more = await visit(canvas, index, numPages);
      canvas.width = 0; // gives the pixels back straight away
      page.cleanup();
      if (more === false) break;
    }
  } finally {
    await opened.destroy().catch(() => undefined);
  }
}
