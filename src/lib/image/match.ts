"use client";

/**
 * A picture carries no font information, so estimate it: draw each word in
 * every library face, fit it to the printed word, and see which looks most
 * like it. Words are compared one at a time because justified and tracked
 * lines stretch the spaces between them.
 */
import {
  LIBRARY,
  libraryCssName,
  loadLibraryFace,
  type FontWeight,
  type LibraryFamily,
} from "@/lib/fonts/library";
import { leanOf } from "./geometry";

export type InkWord = {
  text: string;
  /** How much each pixel is ink (0 to 1), cropped to the ink. */
  mask: Float32Array;
  width: number;
  height: number;
  left: number;
  top: number;
};

export type FaceMatch = {
  family: LibraryFamily;
  weight: FontWeight;
  italic: boolean;
  score: number;
  /** All in image pixels, apart from letter spacing in em. */
  fontSize: number;
  originX: number;
  baseline: number;
  letterSpacing: number;
  /** Where each word sits, for measuring how far a line is tilted. */
  points: Array<{ x: number; baseline: number }>;
};

const SHAPE_HEIGHT = 40;
const MAX_SHAPE_WIDTH = 480;
/** The widest word drawn at picture proportions, in shape pixels. */
const MAX_DRAWN_WIDTH = 1600;

export const faceKey = (match: Pick<FaceMatch, "family" | "weight" | "italic">) =>
  `${match.family.id}:${match.weight}${match.italic ? "i" : ""}`;

/** Soften edges so a one-pixel offset doesn't count as a mismatch. */
function blur(data: Float32Array, width: number, height: number): Float32Array {
  const output = new Float32Array(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) sum += data[ny * width + nx];
        }
      }
      output[y * width + x] = sum / 9;
    }
  }
  return output;
}

/** Area-average a mask to a new size. */
function resampleMask(mask: Float32Array, fromWidth: number, fromHeight: number, width: number, height: number): Float32Array {
  const output = new Float32Array(width * height);
  const sx = fromWidth / width;
  const sy = fromHeight / height;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(fromHeight, Math.ceil((y + 1) * sy)));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(fromWidth, Math.ceil((x + 1) * sx)));
      let sum = 0;
      for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) sum += mask[v * fromWidth + u];
      output[y * width + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return output;
}

function resample(word: InkWord, width: number, height: number): Float32Array {
  return resampleMask(word.mask, word.width, word.height, width, height);
}

type Shape = { data: Float32Array; width: number };

/** The widths of strokes crossed level, in pixels, with soft edges counted by their cover. */
export function strokeRuns(mask: Float32Array, width: number, height: number): number[] {
  const runs: number[] = [];
  for (let y = 0; y < height; y += 1) {
    let run = 0;
    for (let x = 0; x <= width; x += 1) {
      const value = x < width ? mask[y * width + x] : 0;
      if (value > 0.1) run += value;
      else if (run > 0) {
        runs.push(run);
        run = 0;
      }
    }
  }
  return runs;
}

const strokeWidth = (mask: Float32Array, width: number, height: number) => {
  const runs = strokeRuns(mask, width, height).sort((a, b) => a - b);
  return runs[runs.length >> 1] ?? 0;
};

function overlap(a: Float32Array, b: Float32Array): number {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i += 1) {
    both += Math.min(a[i], b[i]);
    either += Math.max(a[i], b[i]);
  }
  return either > 0 ? both / either : 0;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/** The median when each value counts as many times as its weight. */
export function weightedMedian(entries: Array<[value: number, weight: number]>): number {
  const sorted = [...entries].sort((a, b) => a[0] - b[0]);
  let remaining = sorted.reduce((sum, [, weight]) => sum + weight, 0) / 2;
  for (const [value, weight] of sorted) {
    remaining -= weight;
    if (remaining <= 0) return value;
  }
  return sorted[sorted.length - 1]?.[0] ?? 0;
}

/** Whether letters were set well apart, going by the clear space between them. */
function setApart(words: InkWord[]): boolean {
  const telling = words.filter((word) => word.text.length >= 3);
  const apart = telling.filter(({ mask, width, height, text }) => {
    const gaps: number[] = [];
    let run = 0;
    for (let x = 0; x < width; x += 1) {
      let inked = false;
      for (let y = 0; y < height && !inked; y += 1) inked = mask[y * width + x] > 0.3;
      if (!inked) run += 1;
      else if (run > 0) {
        gaps.push(run);
        run = 0;
      }
    }
    return gaps.length >= (text.length - 1) * 0.8 && median(gaps) > height * 0.22;
  });
  return apart.length * 2 > telling.length;
}

/** Draw a word from (x, y), its letters `gap` further apart than the font sets them. */
function write(context: CanvasRenderingContext2D, text: string, x: number, y: number, gap: number) {
  if (!gap) return context.fillText(text, x, y);
  let cursor = x;
  for (const letter of text) {
    context.fillText(letter, cursor, y);
    cursor += context.measureText(letter).width + gap;
  }
}

/** Lettering this short on the picture is compared as the picture would show it. */
const SMALL = 48;
/** The least lean that italic type shows, and one that upright type never does, in degrees. */
const ITALIC = 2;
const LEANING = 5;
/** How much better a face must look to be taken against the way the strokes stand. */
const AGAINST_LEAN = 0.03;

class Matcher {
  private context: CanvasRenderingContext2D;
  private shapes = new Map<InkWord, Shape>();
  private small = document.createElement("canvas");
  private large = document.createElement("canvas");

  constructor(private enlarged: number) {
    const canvas = document.createElement("canvas");
    canvas.width = MAX_SHAPE_WIDTH;
    canvas.height = SHAPE_HEIGHT;
    this.context = canvas.getContext("2d", { willReadFrequently: true })!;
  }

  private shapeOf(word: InkWord): Shape {
    let shape = this.shapes.get(word);
    if (!shape) {
      const width = Math.max(6, Math.min(MAX_SHAPE_WIDTH, Math.round((word.width / word.height) * SHAPE_HEIGHT)));
      shape = { width, data: blur(resample(word, width, SHAPE_HEIGHT), width, SHAPE_HEIGHT) };
      this.shapes.set(word, shape);
    }
    return shape;
  }

  /**
   * A word drawn at the picture's own size and enlarged as the picture was, so
   * that it softens and thickens the way the printed one did.
   */
  private sketch(font: string, text: string, size: number, gap: number): InkWord | null {
    const context = this.small.getContext("2d")!;
    context.font = font.replace("100px", `${size}px`);
    const metrics = context.measureText(text);
    this.small.width = Math.ceil(metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight + gap * (text.length - 1)) + 4;
    this.small.height = Math.ceil(metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent) + 4;
    context.font = font.replace("100px", `${size}px`);
    write(context, text, metrics.actualBoundingBoxLeft + 2, metrics.actualBoundingBoxAscent + 2, gap);
    this.large.width = Math.round(this.small.width * this.enlarged);
    this.large.height = Math.round(this.small.height * this.enlarged);
    const view = this.large.getContext("2d", { willReadFrequently: true })!;
    view.drawImage(this.small, 0, 0, this.large.width, this.large.height);
    const { width, height } = this.large;
    const pixels = view.getImageData(0, 0, width, height).data;
    // Full strength is judged as for the picture's ink: by the strongest pixels
    // and those near them, not the single darkest. Small lettering has few solid
    // pixels, and judging the two differently makes the picture's look bold.
    const inked: number[] = [];
    for (let i = 3; i < pixels.length; i += 4) inked.push(pixels[i]);
    inked.sort((a, b) => b - a);
    const near = inked[Math.floor(inked.length * 0.01)] * 0.85;
    const solid = inked.filter((alpha) => alpha >= near);
    const strongest = solid.reduce((sum, alpha) => sum + alpha, 0) / solid.length;
    if (!strongest) return null;

    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    const value = (x: number, y: number) =>
      Math.min(1, Math.max(0, (pixels[(y * width + x) * 4 + 3] / strongest - 0.15) / 0.7));
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (value(x, y) <= 0.5) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    if (right < left) return null;
    const mask = new Float32Array((right - left + 1) * (bottom - top + 1));
    for (let y = top, i = 0; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) mask[i++] = value(x, y);
    return { text, mask, width: right - left + 1, height: bottom - top + 1, left: 0, top: 0 };
  }

  async score(family: LibraryFamily, weight: FontWeight, italic: boolean, words: InkWord[]): Promise<FaceMatch | null> {
    await loadLibraryFace(family, weight, italic, words.map((word) => word.text).join(""));
    const context = this.context;
    const font = `${italic ? "italic " : ""}${weight} 100px "${libraryCssName(family)}"`;
    let total = 0;
    let weights = 0;
    const heights: Array<[number, number]> = [];
    const widths: Array<[number, number]> = [];
    const fitted: Array<{ word: InkWord; inkWidth: number; left: number; ascent: number }> = [];
    // Letters set apart are compared set apart: stretched to fit, only wide faces would do.
    const apart = setApart(words);

    for (const word of words) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.font = font;
      const metrics = context.measureText(word.text);
      const inkWidth = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
      const inkHeight = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
      if (inkWidth <= 0 || inkHeight <= 0) continue;

      const shape = this.shapeOf(word);
      const native = word.height / this.enlarged;
      const gaps = word.text.length - 1;
      const gap = apart && gaps > 0 ? Math.max(0, (word.width * inkHeight) / word.height - inkWidth) / gaps : 0;
      const spanned = inkWidth + gap * gaps;
      // The candidate is set at its natural proportions first; where it is
      // laid over the printed shape below is another matter.
      let drawn: Float32Array;
      let drawnWidth: number;
      // Blur hides a little extra weight, so stroke widths are weighed as well.
      let heaviness = 0;
      if (native < SMALL) {
        const printed = this.sketch(font, word.text, (native / inkHeight) * 100, (gap * native) / inkHeight);
        if (!printed) continue;
        const own = strokeWidth(word.mask, word.width, word.height);
        const its = strokeWidth(printed.mask, printed.width, printed.height);
        if (own && its) heaviness = Math.abs(Math.log((own * printed.height) / (its * word.height)));
        drawnWidth = Math.max(1, Math.round((printed.width * SHAPE_HEIGHT) / printed.height));
        drawn = resample(printed, drawnWidth, SHAPE_HEIGHT);
      } else {
        const scale = SHAPE_HEIGHT / inkHeight;
        drawnWidth = Math.min(MAX_DRAWN_WIDTH, Math.max(1, Math.ceil(spanned * scale)));
        context.canvas.width = drawnWidth;
        context.canvas.height = SHAPE_HEIGHT;
        context.setTransform(scale, 0, 0, scale, 0, 0);
        context.font = font;
        write(context, word.text, metrics.actualBoundingBoxLeft, metrics.actualBoundingBoxAscent, gap);
        const pixels = context.getImageData(0, 0, drawnWidth, SHAPE_HEIGHT).data;
        drawn = new Float32Array(drawnWidth * SHAPE_HEIGHT);
        for (let i = 0; i < drawn.length; i += 1) drawn[i] = pixels[i * 4 + 3] / 255;
        const own = strokeWidth(shape.data, shape.width, SHAPE_HEIGHT);
        const its = strokeWidth(drawn, drawnWidth, SHAPE_HEIGHT);
        if (own && its) heaviness = Math.abs(Math.log(own / its));
      }

      // Letterforms are compared at the printed word's own proportions: a
      // picture taken at a slight angle squeezes every letter the same way,
      // which says nothing about the face, and a face whose widths are wrong
      // still shows it — stretched letterforms overlap badly, and its natural
      // proportions are weighed by the ratio below.
      const ratio = Math.abs(Math.log(spanned / inkHeight / (word.width / word.height)));
      const drawnFit = resampleMask(drawn, drawnWidth, SHAPE_HEIGHT, shape.width, SHAPE_HEIGHT);
      const ov = overlap(shape.data, blur(drawnFit, shape.width, SHAPE_HEIGHT));
      const value = ov * Math.exp(-0.6 * ratio - 0.3 * heaviness);
      total += value * word.text.length;
      weights += word.text.length;

      heights.push([(word.height / inkHeight) * 100, word.text.length]);
      if (word.text.length >= 2) widths.push([(word.width / inkWidth) * 100, word.text.length]);
      fitted.push({ word, inkWidth, left: metrics.actualBoundingBoxLeft, ascent: metrics.actualBoundingBoxAscent });
    }
    if (weights === 0) return null;

    const tall = weightedMedian(heights);
    const wide = widths.length > 0 ? weightedMedian(widths) : tall;
    // Letters set apart show as words much wider than their height explains,
    // by about the same amount per letter in each.
    const extra = fitted
      .filter(({ word }) => word.text.length >= 3)
      .map(({ word, inkWidth }) => (word.width - (inkWidth * tall) / 100) / (word.text.length - 1) / tall);
    const spacing = median(extra);
    const tracked =
      Math.abs(spacing) >= 0.055 && extra.filter((value) => Math.abs(value - spacing) < 0.05).length * 2 > extra.length;
    // Untracked, the width is the longer and so the finer measure of size.
    const fontSize = !tracked && Math.abs(wide / tall - 1) <= 0.12 ? Math.sqrt(wide * tall) : tall;
    const baselineOf = ({ word, ascent }: (typeof fitted)[number]) => word.top + (ascent * fontSize) / 100;

    return {
      family,
      weight,
      italic,
      score: total / weights,
      fontSize,
      originX: words[0].left + (fitted[0].word === words[0] ? (fitted[0].left * fontSize) / 100 : 0),
      baseline: median(fitted.map(baselineOf)),
      letterSpacing: tracked ? spacing : 0,
      points: fitted.map((entry) => ({ x: entry.word.left + entry.word.width / 2, baseline: baselineOf(entry) })),
    };
  }

  /**
   * How close to full strength this face comes when set at the picture's own
   * size and enlarged as the picture was. Thin strokes never quite get there.
   */
  strength(match: FaceMatch, words: InkWord[], enlarged: number): number {
    const size = match.fontSize / enlarged;
    const small = document.createElement("canvas");
    small.width = Math.ceil(words.reduce((sum, word) => sum + word.width / enlarged + size, size));
    small.height = Math.ceil(size * 1.8);
    const context = small.getContext("2d")!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, small.width, small.height);
    context.fillStyle = "#000000";
    context.font = `${match.italic ? "italic " : ""}${match.weight} ${size}px "${libraryCssName(match.family)}"`;
    let cursor = size / 2;
    for (const word of words) {
      for (const part of match.letterSpacing ? [...word.text] : [word.text]) {
        context.fillText(part, cursor, size * 1.25);
        cursor += context.measureText(part).width + match.letterSpacing * size;
      }
      cursor += size * 0.3;
    }

    const large = document.createElement("canvas");
    large.width = Math.round(small.width * enlarged);
    large.height = Math.round(small.height * enlarged);
    const view = large.getContext("2d", { willReadFrequently: true })!;
    view.drawImage(small, 0, 0, large.width, large.height);
    const pixels = view.getImageData(0, 0, large.width, large.height).data;
    const inked: number[] = [];
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 235) inked.push(1 - pixels[i] / 255);
    if (inked.length === 0) return 1;
    // Judged as the picture's own ink is: the strongest pixels and those near them.
    inked.sort((a, b) => b - a);
    const strongest = inked[Math.floor(inked.length * 0.02)];
    const solid = inked.filter((value) => value >= strongest * 0.85);
    return solid.reduce((sum, value) => sum + value, 0) / solid.length;
  }

  /**
   * The best faces for one line, most alike first. Words are in reading order.
   * The families in `also` are looked at closely whatever a first look says.
   * Lettering whose strokes stand straight is all but certainly not italic.
   */
  async rank(words: InkWord[], also: LibraryFamily[] = []): Promise<FaceMatch[]> {
    const telling = [...words].sort((a, b) => b.text.length - a.text.length);
    const pick = (count: number) => {
      const chosen = new Set(telling.slice(0, count));
      return words.filter((word, index) => index === 0 || chosen.has(word));
    };
    const lean = leanOf(words);
    const weighed = (match: FaceMatch) => {
      const against = lean !== null && (match.italic ? lean < ITALIC : lean >= LEANING);
      return against ? { ...match, score: match.score - AGAINST_LEAN } : match;
    };

    // First the upright faces of every family, and the italic ones for lettering
    // that leans or can't be told, then every style of the closest sixteen.
    const first: FaceMatch[] = [];
    const few = pick(3);
    const styles = lean === null || lean >= ITALIC ? ["400", "700", "400i", "700i"] : ["400", "700"];
    for (const family of LIBRARY) {
      for (const style of styles) {
        if (!family.styles.includes(style)) continue;
        const match = await this.score(family, style.startsWith("7") ? 700 : 400, style.endsWith("i"), few);
        if (match) first.push(weighed(match));
      }
    }
    first.sort((a, b) => b.score - a.score);
    const shortlist = new Set([...new Set(first.map((match) => match.family))].slice(0, 20).concat(also));

    const final: FaceMatch[] = [];
    const more = pick(9);
    for (const family of shortlist) {
      for (const style of family.styles) {
        const match = await this.score(family, style.startsWith("7") ? 700 : 400, style.endsWith("i"), more);
        if (match) final.push(weighed(match));
      }
    }
    return final.sort((a, b) => b.score - a.score);
  }
}

/** `enlarged` is how many times larger the picture being read is than the original. */
export function createMatcher(enlarged = 1) {
  return new Matcher(enlarged);
}
