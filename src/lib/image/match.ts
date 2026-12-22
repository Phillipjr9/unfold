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
};

const SHAPE_HEIGHT = 40;
const MAX_SHAPE_WIDTH = 480;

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
function resample(word: InkWord, width: number, height: number): Float32Array {
  const output = new Float32Array(width * height);
  const sx = word.width / width;
  const sy = word.height / height;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(word.height, Math.ceil((y + 1) * sy)));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(word.width, Math.ceil((x + 1) * sx)));
      let sum = 0;
      for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) sum += word.mask[v * word.width + u];
      output[y * width + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return output;
}

type Shape = { data: Float32Array; width: number };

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

class Matcher {
  private context: CanvasRenderingContext2D;
  private shapes = new Map<InkWord, Shape>();

  constructor() {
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

  async score(family: LibraryFamily, weight: FontWeight, italic: boolean, words: InkWord[]): Promise<FaceMatch | null> {
    await loadLibraryFace(family, weight, italic, words.map((word) => word.text).join(""));
    const context = this.context;
    const font = `${italic ? "italic " : ""}${weight} 100px "${libraryCssName(family)}"`;
    let total = 0;
    let weights = 0;
    const sizes: number[] = [];
    const origins: number[] = [];
    const baselines: number[] = [];
    const spacings: number[] = [];

    for (const [index, word] of words.entries()) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.font = font;
      const metrics = context.measureText(word.text);
      const inkWidth = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
      const inkHeight = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
      if (inkWidth <= 0 || inkHeight <= 0) continue;

      const shape = this.shapeOf(word);
      context.clearRect(0, 0, MAX_SHAPE_WIDTH, SHAPE_HEIGHT);
      context.setTransform(shape.width / inkWidth, 0, 0, SHAPE_HEIGHT / inkHeight, 0, 0);
      context.font = font;
      context.fillText(word.text, metrics.actualBoundingBoxLeft, metrics.actualBoundingBoxAscent);
      const pixels = context.getImageData(0, 0, shape.width, SHAPE_HEIGHT).data;
      const drawn = new Float32Array(shape.width * SHAPE_HEIGHT);
      for (let i = 0; i < drawn.length; i += 1) drawn[i] = pixels[i * 4 + 3] / 255;

      // Stretching to fit hides proportions, so weigh those separately.
      const ratio = Math.abs(Math.log(inkWidth / inkHeight / (word.width / word.height)));
      const value = overlap(shape.data, blur(drawn, shape.width, SHAPE_HEIGHT)) * Math.exp(-1.6 * ratio);
      total += value * word.text.length;
      weights += word.text.length;

      const size = (word.height / inkHeight) * 100;
      sizes.push(size);
      baselines.push(word.top + (metrics.actualBoundingBoxAscent * size) / 100);
      if (index === 0) origins.push(word.left + (metrics.actualBoundingBoxLeft * size) / 100);
      if (word.text.length >= 3) {
        spacings.push((word.width - (inkWidth * size) / 100) / (word.text.length - 1) / size);
      }
    }
    if (weights === 0) return null;
    return {
      family,
      weight,
      italic,
      score: total / weights,
      fontSize: median(sizes),
      originX: origins[0] ?? words[0].left,
      baseline: median(baselines),
      letterSpacing: spacings.length > 0 ? median(spacings) : 0,
    };
  }

  /** The best faces for one line, most alike first. Words are in reading order. */
  async rank(words: InkWord[]): Promise<FaceMatch[]> {
    const telling = [...words].sort((a, b) => b.text.length - a.text.length);
    const pick = (count: number) => {
      const chosen = new Set(telling.slice(0, count));
      return words.filter((word, index) => index === 0 || chosen.has(word));
    };

    // First the upright faces of every family, then every style of the closest ten.
    const first: FaceMatch[] = [];
    const few = pick(3);
    for (const family of LIBRARY) {
      for (const weight of [400, 700] as const) {
        if (!family.styles.includes(String(weight))) continue;
        const match = await this.score(family, weight, false, few);
        if (match) first.push(match);
      }
    }
    first.sort((a, b) => b.score - a.score);
    const shortlist = [...new Set(first.map((match) => match.family))].slice(0, 10);

    const final: FaceMatch[] = [];
    const more = pick(6);
    for (const family of shortlist) {
      for (const style of family.styles) {
        const match = await this.score(family, style.startsWith("7") ? 700 : 400, style.endsWith("i"), more);
        if (match) final.push(match);
      }
    }
    return final.sort((a, b) => b.score - a.score);
  }
}

export function createMatcher() {
  return new Matcher();
}
