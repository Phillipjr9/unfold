"use client";

/**
 * The weight and slant a block was actually rendered in, read off the
 * rendered page's own pixels.
 *
 * A PDF whose fonts are carried by the file says plainly whether they are
 * bold or leaning, and those flags are trusted. One that only names its
 * fonts (the built-in Courier/Times/Helvetica, or a font not stored in the
 * file) gives no reliable flag at all: the page was drawn in whatever face
 * the reader had, heavier or leaning or neither, while the flags may say
 * otherwise. Redrawing from the flags then comes back thinner or upright.
 *
 * So, for such a block, we measure the print itself: how wide the letter
 * stems are through the middle of the line, and how far the tops of the
 * letters lean over their feet — each against the same words set in the
 * regular face and in the bold one, measured the same way. Only a reading
 * that lands clearly on one side is believed; anything between is left to
 * the flags, so this can correct a wrong flag but never invent one.
 */
import type { DocumentFont } from "@/lib/fonts/document";
import { clamp } from "@/lib/format";
import { resolveFont, type ResolvedFont } from "@/lib/fonts/resolve";
import type { TextBlock } from "@/lib/types";
import { canvasFont, loadFonts } from "./compose";
import { printedLinesOf } from "./reflow";

export type StyleReading = { bold?: boolean; italic?: boolean };

type Rgb = [number, number, number];

/** How far a pixel must sit from the paper to count as ink: past the soft edge, in the stroke's core. */
const INK_DISTANCE = 80;

function rgbOf(hex: string): Rgb {
  const value = hex.replace("#", "").trim();
  const full = value.length === 3 ? [...value].map((each) => each + each).join("") : value;
  const parsed = Number.parseInt(full || "ffffff", 16);
  return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
}

const isInk = (data: Uint8ClampedArray, at: number, paper: Rgb): boolean => {
  const dr = data[at] - paper[0];
  const dg = data[at + 1] - paper[1];
  const db = data[at + 2] - paper[2];
  return dr * dr + dg * dg + db * db > INK_DISTANCE * INK_DISTANCE;
};

function medianOf(values: number[]): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted[Math.floor(sorted.length / 2)];
  return sorted.length % 2 ? middle : (middle + sorted[sorted.length / 2 - 1]) / 2;
}

/**
 * The middle letter-stem width, in pixels, through the band of rows given:
 * the ink runs across those rows at their median. A run is measured by its
 * ink mass — each pixel counted by how far it sits from the paper, toward
 * black — so a stem's soft edges count in part, and the width read is the
 * stem's own at any size. Counting whole pixels past a threshold instead
 * reads a small stem's edges as more of it than they are, heavier and
 * heavier the smaller the type, until regular print measured against
 * references set large reads as bold. Runs longer than a stem could be —
 * a crossbar, a rule — are passed over, and a row inked right across its
 * box (a rule on the page) says nothing.
 */
export function medianRun(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  paper: Rgb,
  y0: number,
  y1: number,
  sizePx: number,
): number | undefined {
  const runs: number[] = [];
  const top = clamp(Math.floor(y0), 0, height);
  const bottom = clamp(Math.ceil(y1), top, height);
  // How far black sits from this paper: a pixel's share of the way there is
  // the part of it the ink covers.
  const furthest =
    Math.sqrt((255 - paper[0]) ** 2 + (255 - paper[1]) ** 2 + (255 - paper[2]) ** 2) || 1;
  for (let y = top; y < bottom; y += 1) {
    let stem = 0;
    let first = -1;
    let last = -1;
    const rowRuns: number[] = [];
    const flush = () => {
      if (stem >= 0.35 && stem <= sizePx * 0.65) rowRuns.push(stem);
      stem = 0;
    };
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const dr = data[at] - paper[0];
      const dg = data[at + 1] - paper[1];
      const db = data[at + 2] - paper[2];
      const covered = Math.sqrt(dr * dr + dg * dg + db * db) / furthest;
      if (covered > 0.18) {
        if (first < 0) first = x;
        last = x;
      }
      if (covered > 0.015) stem += Math.min(covered, 1);
      else flush();
    }
    flush();
    if (first >= 0 && last - first + 1 <= width * 0.96) runs.push(...rowRuns);
  }
  return runs.length >= 16 ? medianOf(runs) : undefined;
}

/**
 * How far the tops of the letters lean over their feet, as a shear (the
 * sideways drift over the vertical drop between the two bands measured):
 * near nought upright, about a fifth for an italic face. Found by sliding
 * the upper band's column profile over the lower one until they agree.
 */
export function shearOf(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  paper: Rgb,
  topY0: number,
  topY1: number,
  botY0: number,
  botY1: number,
  sizePx: number,
): number | undefined {
  const profile = (y0: number, y1: number): { counts: Uint16Array; total: number } => {
    const counts = new Uint16Array(width);
    let total = 0;
    const top = clamp(Math.floor(y0), 0, height);
    const bottom = clamp(Math.ceil(y1), top, height);
    for (let y = top; y < bottom; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (isInk(data, (y * width + x) * 4, paper)) {
          counts[x] += 1;
          total += 1;
        }
      }
    }
    return { counts, total };
  };
  const upper = profile(topY0, topY1);
  const lower = profile(botY0, botY1);
  if (upper.total < 24 || lower.total < 24) return undefined;
  const drop = (botY0 + botY1) / 2 - (topY0 + topY1) / 2;
  if (drop < sizePx * 0.2) return undefined;
  const furthest = Math.round(sizePx * 0.35);
  const score = (dx: number): number => {
    let sum = 0;
    for (let x = 0; x < width; x += 1) {
      const other = x + dx;
      if (other < 0 || other >= width) continue;
      sum += Math.min(upper.counts[x], lower.counts[other]);
    }
    return sum;
  };
  let bestDx = 0;
  let bestScore = score(0);
  for (let step = 1; step <= furthest; step += 1) {
    for (const dx of [step, -step]) {
      const value = score(dx);
      if (value > bestScore) {
        bestScore = value;
        bestDx = dx;
      }
    }
  }
  return bestDx / drop;
}

/** The same readings on words set afresh in a face, at a known size. */
function renderRef(
  resolved: ResolvedFont,
  text: string,
  sizePx: number,
): { run: number; shear?: number } | undefined {
  const scaleUp = clamp(160 / sizePx, 2, 6);
  const fontPx = sizePx * scaleUp;
  const font = canvasFont(resolved, fontPx);
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) return undefined;
  measure.font = font;
  const width = Math.ceil(measure.measureText(text).width) + 16;
  const height = Math.ceil(fontPx * 1.7);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(8, width);
  canvas.height = Math.max(8, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000000";
  context.textBaseline = "alphabetic";
  context.fontKerning = "normal";
  context.font = font;
  const baseline = fontPx * 1.15;
  context.fillText(text, 8, baseline);
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const paper: Rgb = [255, 255, 255];
  const run = medianRun(data, canvas.width, canvas.height, paper, baseline - fontPx * 0.52, baseline - fontPx * 0.06, fontPx);
  if (run === undefined) return undefined;
  const shear = shearOf(
    data,
    canvas.width,
    canvas.height,
    paper,
    baseline - fontPx * 0.85,
    baseline - fontPx * 0.5,
    baseline - fontPx * 0.3,
    baseline - fontPx * 0.03,
    fontPx,
  );
  return { run: run / scaleUp, shear };
}

/**
 * The weight and slant this block is rendered in, from its printed lines on
 * a page image `scale` times the page's own size. Nothing where the file
 * carries the font (its flags are the truth), where the block is tilted or
 * too small to read, or where the print sits between the faces measured.
 * A block read from a picture is measured the same way, against the library
 * face it was matched to: its flags are that matcher's guess, and the print
 * itself has the last word. Lines are taken as printed, so a block that has
 * been dragged is still measured where its words actually are on the page
 * being read.
 */
export async function readBlockStyle(
  context: CanvasRenderingContext2D,
  block: TextBlock,
  scale: number,
  fonts: DocumentFont[],
): Promise<StyleReading> {
  if (block.isNew || !printedLinesOf(block).length) return {};
  if (Math.abs(block.angle ?? 0) > 2) return {};
  if (!(scale > 0)) return {};
  try {
    const face = resolveFont(block, block.originalText || block.text, fonts);
    if (face.origin === "embedded") return {};
    const paper = rgbOf(block.background || "#ffffff");
    const lines = [...printedLinesOf(block)].sort((a, b) => b.width - a.width).slice(0, 4);
    const printed: number[] = [];
    const regular: number[] = [];
    const bold: number[] = [];
    const shears: number[] = [];
    const refShears: number[] = [];
    for (const line of lines) {
      const text = line.text.trim();
      if (text.length < 3) continue;
      const sizePx = block.fontSize * scale;
      if (sizePx < 10 || line.width * scale < sizePx * 4) continue;
      const x0 = Math.max(0, Math.floor(line.x * scale) - 2);
      const x1 = Math.min(context.canvas.width, Math.ceil((line.x + line.width) * scale) + 2);
      const width = x1 - x0;
      if (width < 8) continue;
      const baseline = line.baseline * scale;
      const y0 = Math.max(0, Math.floor(baseline - sizePx * 1.05));
      const y1 = Math.min(context.canvas.height, Math.ceil(baseline + sizePx * 0.35));
      if (y1 - y0 < 8) continue;
      const data = context.getImageData(x0, y0, width, y1 - y0).data;
      const at = baseline - y0;
      const run = medianRun(data, width, y1 - y0, paper, at - sizePx * 0.52, at - sizePx * 0.06, sizePx);
      const shear = shearOf(
        data,
        width,
        y1 - y0,
        paper,
        at - sizePx * 0.85,
        at - sizePx * 0.5,
        at - sizePx * 0.3,
        at - sizePx * 0.03,
        sizePx,
      );
      const regularFace = resolveFont({ ...block, bold: false, italic: false }, text, fonts);
      const boldFace = resolveFont({ ...block, bold: true, italic: false }, text, fonts);
      await loadFonts(regularFace, text);
      await loadFonts(boldFace, text);
      const regularRef = renderRef(regularFace, text, sizePx);
      const boldRef = renderRef(boldFace, text, sizePx);
      if (run !== undefined && regularRef) {
        printed.push(run);
        regular.push(regularRef.run);
        if (boldRef) bold.push(boldRef.run);
      }
      if (shear !== undefined && regularRef?.shear !== undefined) {
        shears.push(shear);
        refShears.push(regularRef.shear);
      }
    }
    const reading: StyleReading = {};
    const stem = medianOf(printed);
    const regularStem = medianOf(regular);
    const boldStem = medianOf(bold);
    if (stem !== undefined && regularStem !== undefined && regularStem > 0) {
      if (boldStem !== undefined && boldStem > regularStem * 1.08) {
        // Nearer to one face than the other, and clearly near it: print
        // rendered in a face a little heavier or lighter than the
        // reference still lands within a tenth of its own weight, and
        // well away from the other, while print between the faces —
        // nearer neither — is left to its flags.
        const toRegular = Math.abs(Math.log(stem / regularStem));
        const toBold = Math.abs(Math.log(stem / boldStem));
        if (toBold <= 0.1 && toBold < toRegular) reading.bold = true;
        else if (toRegular <= 0.1 && toRegular <= toBold) reading.bold = false;
      } else if (stem >= regularStem * 1.25) reading.bold = true;
      else if (stem <= regularStem * 0.92) reading.bold = false;
    }
    const lean = medianOf(shears);
    const refLean = medianOf(refShears);
    if (lean !== undefined && refLean !== undefined) {
      if (lean - refLean > 0.1) reading.italic = true;
      else if (lean - refLean < 0.035) reading.italic = false;
    }
    return reading;
  } catch {
    return {};
  }
}
