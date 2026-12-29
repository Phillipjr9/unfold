"use client";

/**
 * Set new words in a picture's own lettering. Where a library font proves to be
 * the one the picture was set in, they are typeset in it and placed by its own
 * metrics. Otherwise each letter is cut out of the picture where it already
 * appears in the same style, and placed the way its font places it; a letter
 * the picture doesn't have is drawn from the closest library font, fitted to
 * match the ones it does.
 */
import { libraryCssName, loadLibraryFace, type FontWeight, type LibraryFamily } from "@/lib/fonts/library";
import { resolveFont } from "@/lib/fonts/resolve";
import { normalizeHexColor } from "@/lib/format";
import type { PageState, TextBlock, TextLine } from "@/lib/types";
import type { Rgb } from "./erase";
import { measureType } from "./calibrate";
import { strokeRuns } from "./match";
import { coloursOf, patchOf, sharp, softened, type Patch } from "./patch";
import { faceOf, paintType, printOf, seatLines, shadesOf, type Print, type Seated } from "./print";
import { printedLinesOf } from "./reflow";

type Box = { x: number; y: number; width: number; height: number };

type Letter = {
  char: string;
  /** Per bitmap pixel: how much of it is ink, and what it adds to the paper. */
  alpha: Float32Array;
  delta: Int16Array;
  width: number;
  height: number;
  /** Bitmap pixels per picture pixel. */
  res: number;
  /** The solid ink within the bitmap, in picture pixels. */
  core: Box;
  /** From the baseline down to the top of the solid ink, in picture pixels. */
  top: number;
  /** Font size in picture pixels. */
  size: number;
  ink: Rgb;
  paper: Rgb;
  /** How much it looks like the letter it was read as, 0 to 1. */
  likeness: number;
  /** Its ink touched no other letter's. */
  whole: boolean;
  /** The stroke width of the word it was cut from, in ems. */
  stroke: number;
  block: string;
};

/** What one block of the picture can lend: its letters and how they are spaced. */
type Source = {
  type: Type;
  size: number;
  letters: Letter[];
  /** How far apart the middles of two letters' ink sit, and how much further than in the library font, in ems. */
  pairs: Array<{ pair: string; step: number; extra: number }>;
  /** Clear space between words, in ems. Both are without the block's letter spacing. */
  spaces: number[];
  /**
   * Where each printed line's letters really sit: `by` picture pixels below the
   * baseline it was read with, which runs through (x, y).
   */
  sits: Array<{ x: number; y: number; by: number }>;
};

type Type = { family: LibraryFamily; weight: FontWeight; italic: boolean; spacing: number };

export type Lettering = {
  /** Where `text` lies from its pen position, in picture pixels, like canvas text metrics. */
  measure(text: string, style?: Seated): { advance: number; left: number; right: number };
  /** Clear space between words, in picture pixels. */
  space: number;
  /** Paint `text` with its pen at (x, baseline), running `angle` degrees below level, in `color` if it has its own. */
  paint(context: CanvasRenderingContext2D, text: string, x: number, baseline: number, angle: number, color?: string, style?: Seated): void;
  /** The characters of `text` the picture doesn't have in this style. */
  missing(text: string): string[];
  /** The characters of `text` this block's own print doesn't have, so no letter of its own can stand for them. */
  lacksOwn(text: string): string[];
  /** How a colour read from some of the block's words shows in print. */
  shade(color: string): string;
  /**
   * Set when the picture's font is known, so that positions follow from its
   * metrics: the block with its words where the font puts them, the styles of
   * words unlike the block's, and the name of the font.
   */
  exact?: { block: TextBlock; styles: Seated[]; font: string };
  /** The font's name, where all new words are typeset in it. */
  matched?: string;
};

/** Font size in picture pixels below which letters aren't cut out and used again. */
const SMALLEST_REUSED = 12;
/** How near a font must come for typesetting in it to beat reusing the picture's letters. */

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
const distance = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const middle = (colors: Rgb[]): Rgb => [0, 1, 2].map((c) => median(colors.map((color) => color[c]))) as Rgb;

function rgb(hex: string): Rgb {
  const value = normalizeHexColor(hex, "#000000").slice(1);
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

/** Letters whose ink ends on the baseline, ones as tall as capitals, and ones as tall as an x. */
const ON_BASELINE = /[ABDEFHIKLMNPRTUVXYZbdhiklmnrxz1457]/;
const TALL = /[A-Z0-9bdfhklÀ-ÖØ-Þ]/;
/** Kinds of character that stand one height within a font: capitals with lining figures, and short letters. */
const HEIGHTS = [/^[0-9A-IK-PR-Z]$/, /^[acemnorsuvwxz]$/];
const SHORT = /[acemnorsuvwxz]/;
const DOTTED = /[ij]/;
/** Characters that look alike enough to lend each other their shape. */
const ALIKE: Record<string, string> = { "’": "'", "‘": "'", "“": '"', "”": '"', "–": "-", "−": "-", "‐": "-", "'": "’", "-": "–" };

// ---------------------------------------------------------------------------
// The library font: where its letters sit, and what they look like.
// ---------------------------------------------------------------------------

let pen: CanvasRenderingContext2D | null = null;

function context2d(): CanvasRenderingContext2D {
  pen ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  return pen;
}

const fontOf = (type: Type, size: number) =>
  `${type.italic ? "italic " : ""}${type.weight} ${size}px "${libraryCssName(type.family)}"`;

function typeOf(block: TextBlock): Type | null {
  // A built-in font's first face is the device name it was rendered in; the
  // library twin behind it is the model the letters the page lacks are
  // fitted to, so it is the type here whatever stands first.
  const faces = resolveFont(block, block.text, []).faces;
  const face = faces.find((each) => each.type === "library") ?? faces[0];
  if (!face || face.type !== "library") return null;
  return { family: face.family, weight: face.weight, italic: face.italic, spacing: block.letterSpacing ?? 0 };
}

/**
 * How tall letters of one kind stand among these, in picture pixels. Nothing
 * when they differ, as old-style figures do.
 */
function standing(letters: Letter[], kind: RegExp) {
  const heights = letters.filter((letter) => letter.whole && kind.test(letter.char)).map((letter) => letter.core.height);
  return heights.length && Math.max(...heights) < Math.min(...heights) * 1.12 ? median(heights) : undefined;
}

function inkOf(type: Type, size: number, text: string) {
  const context = context2d();
  // Measured large and scaled down: at its own size, the edges of the ink are
  // given in whole pixels, which would space letters unevenly.
  context.font = fontOf(type, 1000);
  context.fontKerning = "normal";
  const metrics = context.measureText(text);
  const scale = size / 1000;
  return {
    advance: metrics.width * scale,
    left: metrics.actualBoundingBoxLeft * scale,
    right: metrics.actualBoundingBoxRight * scale,
    ascent: metrics.actualBoundingBoxAscent * scale,
    descent: metrics.actualBoundingBoxDescent * scale,
  };
}

/**
 * From the middle of one letter's ink to the next's, as the library font sets
 * them. Middles hold up where the print's letters are shaped a little
 * differently, with feet the font doesn't have, say.
 */
function libraryStep(type: Type, size: number, before: string, after: string): number {
  const a = inkOf(type, size, before);
  const b = inkOf(type, size, after);
  const pen = inkOf(type, size, before + after).advance - b.advance + type.spacing * size;
  return pen + (b.right - b.left) / 2 - (a.right - a.left) / 2;
}

/** Clear space between two letters as the library font sets them. */
function libraryGap(type: Type, size: number, before: string, after: string): number {
  const a = inkOf(type, size, before);
  const b = inkOf(type, size, after);
  const start = inkOf(type, size, before + after).advance - b.advance + type.spacing * size;
  return start - b.left - a.right;
}

type Shape = { kx: number; ky: number; bold: number; blur: number; slant?: number };
/** How drawn letters are reshaped to pass for a picture's: scales, extra stroke in ems, blur in pixels. */
type Fit = { kx: number; tall: number; short: number; bold: number; blur: number };

/** A library letter as ink coverage, with the pen at (originX, originY). */
function drawLetter(type: Type, char: string, size: number, res: number, { kx, ky, bold, blur, slant = 0 }: Shape) {
  const ink = inkOf(type, size, char);
  // A leaned letter's top swings out past its foot; leave room for the swing.
  const reach = Math.abs(slant) * Math.max(ink.ascent, ink.descent) * ky;
  const margin = Math.ceil((2 + Math.abs(bold) + blur * 3) * res + reach * res);
  const originX = Math.ceil(Math.max(0, ink.left) * kx * res) + margin;
  const originY = Math.ceil(Math.max(0, ink.ascent) * ky * res) + margin;
  const context = context2d();
  const canvas = context.canvas;
  canvas.width = originX + Math.ceil(Math.max(0, ink.right) * kx * res) + margin;
  canvas.height = originY + Math.ceil(Math.max(0, ink.descent) * ky * res) + margin;
  context.setTransform(res * kx, 0, -slant * res * ky, res * ky, originX, originY);
  context.font = fontOf(type, size);
  context.fillStyle = "#000000";
  context.fillText(char, 0, 0);
  if (bold !== 0) {
    // Thicken by stroking the outline, or thin by rubbing it out.
    context.globalCompositeOperation = bold > 0 ? "source-over" : "destination-out";
    context.strokeStyle = "#000000";
    context.lineJoin = "round";
    context.lineWidth = Math.abs(bold);
    context.strokeText(char, 0, 0);
    context.globalCompositeOperation = "source-over";
  }
  const { width, height } = canvas;
  const pixels = context.getImageData(0, 0, width, height).data;
  let alpha: Float32Array = new Float32Array(width * height);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = pixels[i * 4 + 3] / 255;
  if (blur > 0) alpha = softened(alpha, width, height, blur * res);
  return { alpha, width, height, originX, originY };
}

function solidBox(alpha: Float32Array, width: number, height: number): Box | null {
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alpha[y * width + x] < 0.5) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * Where ink's sides really fall, between pixels, from how far the columns at
 * each are covered. `left` and `right` bound its solid part.
 */
function sidesOf(alpha: Float32Array, width: number, height: number, left: number, right: number) {
  const column = (x: number) => {
    if (x < 0 || x >= width) return 0;
    let most = 0;
    for (let y = 0; y < height; y += 1) most = Math.max(most, alpha[y * width + x]);
    return most;
  };
  return {
    from: Math.min(left + 0.5, left + 1 - column(left) - column(left - 1)),
    to: Math.max(right - 0.5, right - 1 + column(right - 1) + column(right)),
  };
}

const GRID_WIDTH = 16;
const GRID_HEIGHT = 20;

/** The ink in a box, averaged onto a small grid so shapes can be compared. */
function grid(alpha: Float32Array, width: number, box: Box): Float32Array {
  const output = new Float32Array(GRID_WIDTH * GRID_HEIGHT);
  for (let gy = 0; gy < GRID_HEIGHT; gy += 1) {
    const y0 = box.y + Math.floor((gy * box.height) / GRID_HEIGHT);
    const y1 = Math.max(y0 + 1, box.y + Math.ceil(((gy + 1) * box.height) / GRID_HEIGHT));
    for (let gx = 0; gx < GRID_WIDTH; gx += 1) {
      const x0 = box.x + Math.floor((gx * box.width) / GRID_WIDTH);
      const x1 = Math.max(x0 + 1, box.x + Math.ceil(((gx + 1) * box.width) / GRID_WIDTH));
      let sum = 0;
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) sum += alpha[y * width + x];
      output[gy * GRID_WIDTH + gx] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return output;
}

function overlap(a: Float32Array, b: Float32Array): number {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i += 1) {
    both += Math.min(a[i], b[i]);
    either += Math.max(a[i], b[i]);
  }
  return either > 0 ? both / either : 0;
}

/** Whether two shapes could be the same letter: alike in outline and proportion. */
function likeness(a: Float32Array, width: number, box: Box, b: Float32Array, otherWidth: number, other: Box): number {
  const proportion = Math.abs(Math.log(box.width / box.height / (other.width / other.height)));
  return overlap(grid(a, width, box), grid(b, otherWidth, other)) * Math.exp(-proportion);
}

/** The ink's total, and how much of it sits in half-inked edge pixels. */
function inkAmount(alpha: Float32Array, res: number) {
  let total = 0;
  let edge = 0;
  for (const value of alpha) {
    total += value;
    // Near paper and near solid are grain and noise, not edge.
    if (value > 0.15 && value < 0.85) edge += Math.min(value, 1 - value);
  }
  return { area: total / (res * res), softness: total ? edge / total : 0 };
}

/**
 * How a picture's letters differ from the library font's: in width and height,
 * in weight (by how much ink each takes) and in softness (by their edges).
 * None of these depends on lining pixels up, which would favour blur.
 */
function fitTo(type: Type, letters: Letter[]): Fit {
  const scale = (values: number[], otherwise: number) =>
    values.length ? Math.min(1.25, Math.max(0.8, median(values))) : otherwise;
  const models = letters.map((letter) => {
    const model = drawLetter(type, letter.char, letter.size, 1, { kx: 1, ky: 1, bold: 0, blur: 0 });
    return { letter, box: solidBox(model.alpha, model.width, model.height) };
  });
  const scales = (bold: number) => {
    const ratios = (pick: (char: string) => boolean, side: "width" | "height") =>
      models.flatMap(({ letter, box }) =>
        box && box[side] > 3 && pick(letter.char) ? [(letter.core[side] - bold * letter.size) / box[side]] : [],
      );
    const tall = scale(ratios((char) => TALL.test(char), "height"), 1);
    return { kx: scale(ratios(() => true, "width"), 1), tall, short: scale(ratios((char) => SHORT.test(char), "height"), tall) };
  };
  const trials = letters.filter((letter) => letter.whole).slice(0, 6);
  const redraw = (letter: Letter, bold: number, blur: number) => {
    const { kx, tall, short } = scales(bold);
    const ky = TALL.test(letter.char) ? tall : short;
    return drawLetter(type, letter.char, letter.size, letter.res, { kx, ky, bold: bold * letter.size, blur });
  };
  const closest = (choices: number[], off: (choice: number, letter: Letter) => number) => {
    let best = choices[0];
    let least = Infinity;
    for (const choice of choices) {
      const value = median(trials.map((letter) => off(choice, letter)));
      if (value < least) {
        least = value;
        best = choice;
      }
    }
    return best;
  };
  if (trials.length === 0) return { ...scales(0), bold: 0, blur: 0 };
  const bold = closest([0, -0.012, 0.012, -0.025, 0.025], (choice, letter) =>
    Math.abs(Math.log(inkAmount(redraw(letter, choice, 0).alpha, letter.res).area / inkAmount(letter.alpha, letter.res).area)),
  );
  const blur = closest([0, 0.35, 0.6, 0.9, 1.25], (choice, letter) =>
    Math.abs(inkAmount(redraw(letter, bold, choice).alpha, letter.res).softness - inkAmount(letter.alpha, letter.res).softness),
  );
  return { ...scales(bold), bold, blur };
}

// ---------------------------------------------------------------------------
// Cutting letters out of the picture.
// ---------------------------------------------------------------------------

type Piece = { pixels: number[]; left: number; right: number; top: number; bottom: number };

function pieceOf(pixels: number[], width: number): Piece {
  const piece: Piece = { pixels, left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const pixel of pixels) {
    const x = pixel % width;
    const y = (pixel - x) / width;
    piece.left = Math.min(piece.left, x);
    piece.right = Math.max(piece.right, x + 1);
    piece.top = Math.min(piece.top, y);
    piece.bottom = Math.max(piece.bottom, y + 1);
  }
  return piece;
}

/** Separate marks of solid ink. */
function marksIn(solid: Uint8Array, width: number, height: number): Piece[] {
  const seen = new Uint8Array(solid.length);
  const marks: Piece[] = [];
  for (let start = 0; start < solid.length; start += 1) {
    if (!solid[start] || seen[start]) continue;
    const pixels = [start];
    seen[start] = 1;
    for (let next = 0; next < pixels.length; next += 1) {
      const x = pixels[next] % width;
      const y = (pixels[next] - x) / width;
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) {
        for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) {
          const at = v * width + u;
          if (!solid[at] || seen[at]) continue;
          seen[at] = 1;
          pixels.push(at);
        }
      }
    }
    marks.push(pieceOf(pixels, width));
  }
  return marks;
}

type Cut = { letter: Omit<Letter, "block">; index: number; left: number; right: number; bottom: number };

/**
 * The letters of one printed word, or as many as can be told apart. The library
 * font says roughly where each should be; the picture's own ink says exactly.
 */
function cutWord(patch: Patch, text: string, type: Type, size: number): Cut[] {
  const colours = coloursOf(patch);
  if (!colours) return [];
  const { ink, paper } = colours;
  const { data, width, height, res, pad, asc } = patch;
  const axis: Rgb = [ink[0] - paper[0], ink[1] - paper[1], ink[2] - paper[2]];
  const length = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2 || 1;
  const alpha = new Float32Array(width * height);
  const solid = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i += 1) {
    const t =
      ((data[i * 3] - paper[0]) * axis[0] + (data[i * 3 + 1] - paper[1]) * axis[1] + (data[i * 3 + 2] - paper[2]) * axis[2]) /
      length;
    alpha[i] = Math.min(1, Math.max(0, t));
    solid[i] = t > 0.5 ? 1 : 0;
  }

  const em = size * res;
  const baseline = asc * res;
  const from = pad * res;
  const to = width - pad * res;
  const marks = marksIn(solid, width, height).filter((mark) => {
    const x = (mark.left + mark.right) / 2;
    const y = (mark.top + mark.bottom) / 2;
    return (
      mark.pixels.length >= Math.max(2, (em * 0.035) ** 2) &&
      x > from - em * 0.08 &&
      x < to + em * 0.08 &&
      y > baseline - em * 1.02 &&
      y < baseline + em * 0.3 &&
      // Not a rule or an underline.
      !(mark.right - mark.left > em * 1.5 && mark.bottom - mark.top < em * 0.12)
    );
  });
  if (marks.length === 0) return [];

  // Where the library font would put each letter, fitted to the word's ink.
  const chars = [...text];
  let typed = "";
  const planned = chars.map((char, index) => {
    typed += char;
    const own = inkOf(type, size, char);
    // Where the pen is for this letter, pulled back by any kerning with the last.
    const start = inkOf(type, size, typed).advance - own.advance + index * type.spacing * size;
    return { left: start - own.left, right: start + own.right };
  });
  const first = Math.min(...marks.map((mark) => mark.left));
  const last = Math.max(...marks.map((mark) => mark.right));
  const span = Math.max(...planned.map((box) => box.right)) - planned[0].left;
  const stretch = (last - first) / span;
  // Far off means the word was misread, or its box holds something else.
  if (!(stretch > res * 0.65 && stretch < res * 1.55)) return [];
  const boxes = planned.map((box) => ({
    left: first + (box.left - planned[0].left) * stretch,
    right: first + (box.right - planned[0].left) * stretch,
  }));

  const own: number[][] = chars.map(() => []);
  const cut = chars.map(() => false);
  const shared = (mark: Piece, index: number) => Math.min(mark.right, boxes[index].right) - Math.max(mark.left, boxes[index].left);
  for (const mark of marks) {
    const covered = boxes.flatMap((box, index) => (shared(mark, index) > (box.right - box.left) * 0.5 ? [index] : []));
    const widest = Math.max(0, ...covered.map((index) => boxes[index].right - boxes[index].left));
    if (covered.length < 2 || mark.right - mark.left < widest * 1.25) {
      let best = 0;
      let most = -Infinity;
      for (let index = 0; index < boxes.length; index += 1) {
        const box = boxes[index];
        // Mostly inside its box, or failing that, the nearest one.
        const value =
          shared(mark, index) > 0
            ? shared(mark, index) / Math.min(mark.right - mark.left, box.right - box.left) +
              shared(mark, index) / (box.right - box.left) / 4
            : -Math.abs((mark.left + mark.right - box.left - box.right) / 2) / em;
        if (value > most) {
          most = value;
          best = index;
        }
      }
      own[best].push(...mark.pixels);
      continue;
    }
    // Letters that touch: cut where the least ink crosses, near where one should end.
    const column = new Float32Array(mark.right - mark.left);
    for (const pixel of mark.pixels) column[(pixel % width) - mark.left] += alpha[pixel];
    const edges = covered.slice(0, -1).map((index) => {
      const expected = (boxes[index].right + boxes[index + 1].left) / 2;
      let edge = Math.round(expected);
      let least = Infinity;
      for (let x = Math.round(expected - em * 0.16); x <= expected + em * 0.16; x += 1) {
        const value = (column[x - mark.left] ?? Infinity) + Math.abs(x - expected) / em;
        if (value < least) {
          least = value;
          edge = x;
        }
      }
      return edge;
    });
    for (const pixel of mark.pixels) {
      let part = 0;
      while (part < edges.length && pixel % width >= edges[part]) part += 1;
      own[covered[part]].push(pixel);
    }
    for (const index of covered) cut[index] = true;
  }

  // Each letter's soft edge is the faint ink nearest to it.
  const owner = new Int32Array(width * height).fill(-1);
  for (const mark of marksIn(solid, width, height)) for (const pixel of mark.pixels) owner[pixel] = -2;
  let front: number[] = [];
  own.forEach((pixels, index) => {
    for (const pixel of pixels) {
      owner[pixel] = index;
      front.push(pixel);
    }
  });
  for (let step = 0; step < Math.max(1, Math.round(em * 0.07)) + 1; step += 1) {
    const next: number[] = [];
    for (const pixel of front) {
      const x = pixel % width;
      const y = (pixel - x) / width;
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) {
        for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) {
          const at = v * width + u;
          if (owner[at] !== -1) continue;
          owner[at] = owner[pixel];
          next.push(at);
        }
      }
    }
    front = next;
  }
  const claimed: number[][] = chars.map(() => []);
  for (let i = 0; i < owner.length; i += 1) if (owner[i] >= 0) claimed[owner[i]].push(i);

  return chars.flatMap((char, index): Cut[] => {
    if (own[index].length === 0) return [];
    const core = pieceOf(own[index], width);
    const all = pieceOf(claimed[index], width);
    const w = all.right - all.left;
    const h = all.bottom - all.top;
    const cover = new Float32Array(w * h);
    const delta = new Int16Array(w * h * 3);
    for (const pixel of claimed[index]) {
      const at = (Math.floor(pixel / width) - all.top) * w + (pixel % width) - all.left;
      cover[at] = alpha[pixel];
      for (let c = 0; c < 3; c += 1) delta[at * 3 + c] = Math.round(data[pixel * 3 + c] - paper[c]);
    }
    const inner = { x: core.left - all.left, y: core.top - all.top, width: core.right - core.left, height: core.bottom - core.top };

    const sides = sidesOf(cover, w, h, core.left - all.left, core.right - all.left);
    const from = sides.from + all.left;
    const to = sides.to + all.left;
    const model = drawLetter(type, char, size, res, { kx: 1, ky: 1, bold: 0, blur: 0 });
    const shape = solidBox(model.alpha, model.width, model.height);
    const alike = shape ? likeness(cover, w, inner, model.alpha, model.width, shape) : 0;
    if (alike < (cut[index] ? 0.4 : 0.28)) return [];
    // A small dot is faint enough to be missed, and the letter is no use without it.
    if (DOTTED.test(char) && shape && inner.height < shape.height * 0.86) return [];
    return [
      {
        index,
        left: from / res - pad,
        right: to / res - pad,
        bottom: core.bottom / res - asc,
        letter: {
          char,
          alpha: cover,
          delta,
          width: w,
          height: h,
          res,
          core: { x: (from - all.left) / res, y: inner.y / res, width: (to - from) / res, height: inner.height / res },
          top: core.top / res - asc,
          size,
          ink,
          paper,
          likeness: alike,
          whole: !cut[index],
          stroke: 0,
        },
      },
    ];
  });
}

/** Cut up every printed word of a block. */
async function sourceOf(context: CanvasRenderingContext2D, block: TextBlock, page: PageState): Promise<Source | null> {
  const original = block.original;
  if (!original) return null;
  const type = typeOf({ ...block, ...original, text: block.originalText, original });
  if (!type) return null;
  type.spacing = original.letterSpacing ?? 0;
  await loadLibraryFace(type.family, type.weight, type.italic, block.originalText);

  const canvas = context.canvas;
  const sx = canvas.width / page.width;
  const sy = canvas.height / page.height;
  const size = original.fontSize * sy;
  const angle = ((block.angle ?? 0) * Math.PI) / 180;
  const source: Source = { type, size, letters: [], pairs: [], spaces: [], sits: [] };
  if (size < 7) return source; // too small to tell letters apart

  // Cut where the words were printed, however far the block has since been
  // dragged: the letters are on the untouched picture at their printed
  // places, and a dragged block's lines now stand somewhere else entirely.
  const lines = printedLinesOf(block);
  for (const [row, line] of lines.entries()) {
    const words = line.words ?? [];
    if (words.length === 0) continue;
    // The spaces of a justified line were stretched, so they aren't the usual ones.
    const stretched = block.justified && row < lines.length - 1;
    const at = (x: number) => ({ x: x * sx, y: (line.baseline + Math.tan(angle) * (x - line.x)) * sy });
    const end = words[words.length - 1].x + words[words.length - 1].width;
    const corners = [at(words[0].x), at(end)];
    const reach = size * 1.6;
    const x = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.x)) - reach));
    const y = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.y)) - reach));
    const right = Math.min(canvas.width, Math.ceil(Math.max(...corners.map((c) => c.x)) + reach));
    const bottom = Math.min(canvas.height, Math.ceil(Math.max(...corners.map((c) => c.y)) + reach));
    if (right - x < 2 || bottom - y < 2) continue;
    const region = context.getImageData(x, y, right - x, bottom - y);

    const found = words.map((word, index) => {
      const patch = patchOf(region, { x, y }, at(word.x), angle, (word.width * sx) / Math.cos(angle), size);
      const cuts = cutWord(patch, word.text, type, size);
      // One bold word in a sentence mustn't lend its comma or figures to the rest.
      const runs = cuts.flatMap((cut) => strokeRuns(cut.letter.alpha, cut.letter.width, cut.letter.height).map((run) => run / cut.letter.res));
      for (const cut of cuts) cut.letter.stroke = runs.length ? median(runs) / size : 0;
      const next = words[index + 1];
      if (next && !stretched) source.spaces.push(((next.x - word.x - word.width) * sx) / size - type.spacing);
      return cuts;
    });

    // The line's own letters say where its baseline really is.
    const sitting = found.flat().filter((cut) => ON_BASELINE.test(cut.letter.char) && cut.letter.whole);
    const drop = sitting.length >= 2 ? median(sitting.map((cut) => cut.bottom)) : 0;
    source.sits.push({ x: line.x * sx, y: line.baseline * sy, by: drop });
    for (const cuts of found) {
      for (const [index, cut] of cuts.entries()) {
        source.letters.push({ ...cut.letter, top: cut.letter.top - drop, block: block.id });
        const before = cuts[index - 1];
        if (!before || before.index !== cut.index - 1 || !before.letter.whole || !cut.letter.whole) continue;
        const step = (cut.left + cut.right - before.left - before.right) / 2;
        source.pairs.push({
          pair: before.letter.char + cut.letter.char,
          step: step / size - type.spacing,
          extra: (step - libraryStep(type, size, before.letter.char, cut.letter.char)) / size,
        });
      }
    }
  }
  return source;
}

// ---------------------------------------------------------------------------
// Setting new words.
// ---------------------------------------------------------------------------

const harvested = new WeakMap<object, Map<string, Promise<Source | null>>>();
/** Fitting the library font to a picture's letters is slow, and typing asks for it again and again. */
const fits = new WeakMap<object, Map<string, Fit>>();

type Placing = { letter: Letter; x: number; top: number; scale: number };

/**
 * Lettering for a block from the picture on `context`, which must not have been
 * painted on yet. `picture` identifies it, so letters are only cut out once.
 * Null when the picture has no letters in the block's style.
 */
export async function letteringFor(
  context: CanvasRenderingContext2D,
  picture: object,
  page: PageState,
  block: TextBlock,
  /** A PDF block whose font the page was rendered in without carrying it
   * (a built-in font): its own printed letters are the exact face, weight
   * and slant, where a substitute's are only metrically alike. */
  allowDocument = false,
): Promise<Lettering | null> {
  if (block.docFont && !allowDocument) return null;
  let type = typeOf(block);
  if (!type) return null;
  const canvas = context.canvas;
  const size = (block.fontSize * canvas.height) / page.height;
  const like = printedLike(page, block);
  const print = like ? await printOf(context, picture, page, like) : null;
  // Where the print itself named a face, letters the picture lacks are drawn
  // from that face — then reshaped to the print — not from the block's guess.
  if (print) type = { family: print.family, weight: print.weight, italic: print.italic, spacing: print.spacing };
  const matched = like && print ? typeset(context, page, block, like, print) : null;
  // The picture's own letters, when there are any, always outrank a library
  // face that merely fits well: a reshaped look-alike is still a different
  // font, and words set in it stop looking like the page they came from.
  // Their spacing comes from the print too, below. The matched face remains
  // for letters the picture lacks, and for sizes too small to cut apart
  // cleanly.
  if (matched && size < SMALLEST_REUSED) return matched;
  // Lettering this small loses its dots and fine strokes when cut apart, and its
  // spacing when set letter by letter. Type in the matched font reads truer.
  if (size < SMALLEST_REUSED) return null;

  let known = harvested.get(picture);
  if (!known) harvested.set(picture, (known = new Map()));
  const read = (from: TextBlock) => {
    const key = `${from.id}@${canvas.width}`;
    let source = known.get(key);
    if (!source) known.set(key, (source = sourceOf(context, from, page)));
    return source;
  };

  // Blocks printed in this style, this one first.
  const printed = page.blocks.filter((other) => other.ocr && !other.isNew && other.original);
  const nearness = (other: TextBlock) => Math.abs(Math.log((other.original!.fontSize * canvas.height) / page.height / size));
  const styled = printed
    .filter((other) => other.original!.bold === block.bold && other.original!.italic === block.italic && nearness(other) < 0.3)
    .sort((a, b) => Number(b.id === block.id) - Number(a.id === block.id) || nearness(a) - nearness(b))
    .slice(0, 60);
  // Awaited one at a time: each reads the picture and draws library letters.
  const sources: Source[] = [];
  for (const other of styled) {
    const source = await read(other);
    if (source) sources.push(source);
  }
  const same = sources.filter((source) => source.type.family.id === type.family.id);
  // The block's own cut letters outrank every guess about its family: the
  // family the matcher settled on, and the family the print was later matched
  // to, can both differ from each other while the letters cut from this very
  // block are certainly the right ones. Gating the pool on either guess left
  // blocks whose two guesses disagreed with no letters of their own at all,
  // so they fell back to the matched face wholesale — a different font.
  const mineFirst = block.original ? await read(block) : null;
  const reference = mineFirst && mineFirst.letters.length >= 2 ? mineFirst.letters : same.flatMap((source) => source.letters);
  if (reference.length < 2) return matched;

  // Text matched to another family may still be the same font; its letters say.
  const others = sources.filter((source) => {
    if (source === mineFirst || same.includes(source) || Math.abs(Math.log(source.size / size)) > 0.12) return false;
    const agreement = source.letters.flatMap((letter) => {
      const twin = reference.find((candidate) => candidate.char === letter.char && candidate.whole);
      if (!twin || !/[\p{L}\p{N}]/u.test(letter.char)) return [];
      const inner = (from: Letter): Box => ({
        x: Math.round(from.core.x * from.res),
        y: Math.round(from.core.y * from.res),
        width: Math.max(1, Math.round(from.core.width * from.res)),
        height: Math.max(1, Math.round(from.core.height * from.res)),
      });
      return [likeness(letter.alpha, letter.width, inner(letter), twin.alpha, twin.width, inner(twin))];
    });
    return agreement.length >= 3 && median(agreement) >= 0.72;
  });
  const lenders = [...new Set([...(mineFirst ? [mineFirst] : []), ...same, ...others])];
  const own = lenders.flatMap((source) => source.letters);
  if (own.length < 2) return matched;
  await loadLibraryFace(type.family, type.weight, type.italic, `${block.text} ${lenders.map((s) => s.letters.map((l) => l.char).join("")).join("")}`);

  const pool = new Map<string, Letter[]>();
  for (const source of lenders) {
    for (const letter of source.letters) pool.set(letter.char, [...(pool.get(letter.char) ?? []), letter]);
  }
  const printedHere =
    mineFirst && mineFirst.letters.length ? mineFirst.letters : same.find((source) => source.letters[0]?.block === block.id)?.letters;
  // The block's own letters say how heavy and what colour it was printed.
  const measured = printedHere && printedHere.length >= 4 ? printedHere : [...pool.values()].flat();
  const strokes = measured.map((letter) => letter.stroke).filter((stroke) => stroke > 0);
  const usualStroke = strokes.length ? median(strokes) : 0;
  const usualInk = middle((printedHere ?? own).map((letter) => letter.ink));
  const worth = (letter: Letter) =>
    letter.likeness +
    (letter.block === block.id ? 0.35 : 0) +
    (letter.whole ? 0.3 : 0) -
    Math.abs(Math.log(letter.size / size)) * 2 -
    (usualStroke && letter.stroke && Math.abs(Math.log(letter.stroke / usualStroke)) > 0.22 ? 1 : 0) -
    (distance(letter.ink, usualInk) > 90 ? 0.4 : 0);
  for (const letters of pool.values()) letters.sort((a, b) => worth(b) - worth(a));

  const recoloured = Boolean(block.original && block.color !== block.original.color);
  const ink = recoloured ? rgb(block.color) : usualInk;
  const paper = printedHere ? middle(printedHere.map((letter) => letter.paper)) : rgb(block.background);
  // Thin coloured strokes read paler than they were printed, so a letter drawn
  // from scratch takes a colour between what was measured and the block's own.
  const drawnInk = recoloured ? ink : ([0, 1, 2].map((c) => (ink[c] + rgb(block.color)[c]) / 2) as Rgb);

  const steps = new Map<string, number[]>();
  for (const source of lenders) {
    for (const { pair, step } of source.pairs) steps.set(pair, [...(steps.get(pair) ?? []), step]);
  }
  const extras = lenders.flatMap((source) => source.pairs.map((pair) => pair.extra));
  const extra = extras.length >= 3 ? median(extras) * size : 0;
  // The block's own word spaces say the most; failing those, others set alike.
  const usual = (from: Source[]) => from.flatMap((source) => source.spaces).filter((value) => value > 0.08 && value < 0.9);
  const alike = lenders.filter((source) => Math.abs(source.type.spacing - type.spacing) < 0.03);
  const spaces = [lenders.filter((source) => source.letters[0]?.block === block.id), alike, lenders]
    .map(usual)
    .find((values) => values.length > 0);
  const space = spaces ? (median(spaces) + type.spacing) * size : libraryGap(type, size, "n ", "n") + extra + type.spacing * size;

  // How this picture's letters differ from the library font's, for drawing the ones it lacks.
  const references = [...pool.values()]
    .map((letters) => letters[0])
    .filter((letter) => /[\p{L}\p{N}]/u.test(letter.char))
    .sort((a, b) => worth(b) - worth(a))
    .slice(0, 12);
  let fit: Fit | undefined;
  const fitted = (): Fit => {
    if (fit) return fit;
    let done = fits.get(picture);
    if (!done) fits.set(picture, (done = new Map()));
    const key = [type.family.id, type.weight, type.italic, ...references.map((l) => `${l.char}${l.block}${l.size}`)].join("|");
    fit = done.get(key) ?? fitTo(type, references);
    done.set(key, fit);
    return fit;
  };

  const drawn = new Map<string, Letter>();
  const draw = (char: string): Letter => {
    let letter = drawn.get(char);
    if (letter) return letter;
    const res = block.angle ? 2 : 1;
    const { kx, tall, short, bold, blur } = fitted();
    const made = drawLetter(type, char, size, res, {
      kx,
      ky: TALL.test(char) ? tall : short,
      bold: bold * size,
      blur,
      // Letters the picture lacks lean as the print leaned.
      slant: print?.slant ?? 0,
    });
    const shape = solidBox(made.alpha, made.width, made.height) ?? { x: 0, y: 0, width: made.width, height: made.height };
    // Measured as cut letters are, so that the two can be spaced alike.
    const { from, to } = sidesOf(made.alpha, made.width, made.height, shape.x, shape.x + shape.width);
    const delta = new Int16Array(made.width * made.height * 3);
    for (let i = 0; i < made.alpha.length; i += 1) {
      for (let c = 0; c < 3; c += 1) delta[i * 3 + c] = Math.round(made.alpha[i] * (drawnInk[c] - paper[c]));
    }
    letter = {
      char,
      alpha: made.alpha,
      delta,
      width: made.width,
      height: made.height,
      res,
      core: { x: from / res, y: shape.y / res, width: (to - from) / res, height: shape.height / res },
      top: (shape.y - made.originY) / res,
      size,
      ink: drawnInk,
      paper,
      likeness: 1,
      whole: true,
      stroke: 0,
      block: block.id,
    };
    drawn.set(char, letter);
    return letter;
  };

  const found = (char: string) => pool.get(char)?.[0] ?? pool.get(ALIKE[char] ?? "")?.[0];

  // This block's own printed letters: the only ones reused for its new words.
  // A letter borrowed from another block was cut at that block's size and
  // setting, and in this line it can stand grossly wrong — raised far above
  // its neighbours, or sunk below them.
  const ownChars = new Set((mineFirst?.letters ?? []).map((letter) => letter.char));

  // How much to scale each block's letters. Sizes as read are only estimates, so
  // letters both blocks have are compared, and small differences are ignored.
  const mine = await read(block);
  const factors = new Map<string, number>();
  for (const source of lenders) {
    const from = source.letters[0]?.block;
    if (!from || from === block.id) continue;
    const ratios = source.letters.flatMap((letter) => {
      const twin = mine?.letters.find((own) => own.char === letter.char && own.whole);
      return twin && letter.whole && /[\p{L}\p{N}]/u.test(letter.char) ? [twin.core.height / letter.core.height] : [];
    });
    const measured = ratios.length >= 3 ? median(ratios) * (size / mine!.size) : size / source.size;
    factors.set(from, Math.abs(measured - 1) < (ratios.length >= 3 ? 0.04 : 0.08) ? 1 : measured);
  }

  /**
   * A borrowed letter's scale by how this block's own letters of its kind
   * stand, since fonts differ in how tall figures are beside short letters.
   */
  const likeOwn = (letter: Letter) => {
    const kind = HEIGHTS.find((each) => each.test(letter.char));
    if (!kind || !mine || letter.block === block.id) return undefined;
    const ours = standing(mine.letters, kind);
    const theirs = standing(lenders.find((source) => source.letters[0]?.block === letter.block)?.letters ?? [], kind);
    return ours && theirs ? (ours / theirs) * (size / mine.size) : undefined;
  };

  /** A baseline as read, moved to where the line's letters sit. */
  const settled = (x: number, baseline: number, angle: number) => {
    const off = (sit: Source["sits"][number]) => Math.abs(sit.y + Math.tan(angle) * (x - sit.x) - baseline);
    const near = mine?.sits.reduce((best, sit) => (off(sit) < off(best) ? sit : best), mine.sits[0]);
    return near && off(near) < size * 0.25 ? baseline + near.by : baseline;
  };

  const scaleOf = (letter: Letter) => {
    const scale = likeOwn(letter) ?? factors.get(letter.block) ?? size / letter.size;
    // A letter lent from a block set very differently stands grossly wrong
    // however it is scaled; keep every borrowed letter near this block's own
    // size, as the blocks that lend are already chosen near it.
    const clamped = Math.min(1.6, Math.max(0.45, scale));
    return Math.abs(clamped - 1) < 0.04 ? 1 : clamped;
  };

  // Clear space between neighbouring ink, as printed: a seen pair's step
  // between ink middles, less the halves of the two ink boxes. A pair the
  // picture never set together — the usual case once a word is edited — is
  // then spaced by this picture's own ink widths plus this gap. Spacing it
  // from a library face's advances instead pulled edited letters apart
  // whenever that face was wider than the print, as a look-alike usually is.
  const inkGaps: number[] = [];
  for (const [pair, seenSteps] of steps) {
    const [leftChar, rightChar] = [...pair];
    const leftLetter = leftChar ? found(leftChar) : undefined;
    const rightLetter = rightChar ? found(rightChar) : undefined;
    if (!leftLetter || !rightLetter) continue;
    const stepPx = (median(seenSteps) + type.spacing) * size;
    inkGaps.push(stepPx - (leftLetter.core.width * scaleOf(leftLetter) + rightLetter.core.width * scaleOf(rightLetter)) / 2);
  }
  const inkGap = inkGaps.length ? Math.min(0.6 * size, Math.max(-0.05 * size, median(inkGaps))) : undefined;

  /** Letters in place, their ink measured from the pen. */
  const compose = (text: string) => {
    const set: Placing[] = [];
    let end = 0;
    let before = "";
    let spaced = 0;
    for (const char of text.normalize("NFC")) {
      if (/\s/.test(char)) {
        spaced += 1;
        continue;
      }
      const letter = found(char) ?? draw(char);
      const scale = scaleOf(letter);
      const width = letter.core.width * scale;
      let x: number;
      if (set.length === 0) {
        x = -inkOf(type, size, char).left + spaced * space;
      } else if (spaced > 0) {
        x = end + space * spaced;
      } else {
        const last = set[set.length - 1];
        const seen = steps.get(before + char);
        const step = seen
          ? (median(seen) + type.spacing) * size
          : inkGap !== undefined
            ? (last.letter.core.width * last.scale + width) / 2 + inkGap
            : libraryStep(type, size, before, char) + extra;
        x = last.x + (last.letter.core.width * last.scale) / 2 + step - width / 2;
      }
      set.push({ letter, x, top: letter.top * scale, scale });
      end = x + width;
      before = char;
      spaced = 0;
    }
    const last = before ? inkOf(type, size, before) : null;
    const advance = (last ? end + last.advance - last.right + type.spacing * size : 0) + spaced * space;
    return { set, advance, left: set.length ? -set[0].x : 0, right: end };
  };

  // The picture's own letters are placed by the picture's own spacing above,
  // never into a matched face's slots: where that face is a look-alike rather
  // than the print's font, its wider advances left the edited letters
  // separated, and its glyphs replaced the originals outright wherever a cut
  // letter was judged unusable. The matched face now serves only as the
  // fallback above when the picture has no letters to lend, as the model the
  // missing letters are fitted to (`draw`), and for words set in a different
  // weight or slant than their block.
  const shades = block.isNew ? new Map<string, string>() : shadesOf(context, page, block, null);
  return {
    shade: (color) => shades.get(color) ?? color,
    measure: (text) => {
      const { advance, left, right } = compose(text);
      return { advance, left, right };
    },
    space,
    missing: (text) => [...new Set([...text.normalize("NFC")].filter((char) => !/\s/.test(char) && !found(char)))],
    lacksOwn: (text) => [...new Set([...text.normalize("NFC")].filter((char) => !/\s/.test(char) && !ownChars.has(char)))],
    paint: (target, text, x, baseline, turned, color, style) => {
      // A word unlike the rest of the block has no letters to lend it.
      if (style && (style.bold !== undefined || style.italic !== undefined) && matched) {
        matched.paint(target, text, x, baseline, turned, color, style);
        return;
      }
      const angle = (turned * Math.PI) / 180;
      const level = block.isNew ? baseline : settled(x, baseline, angle);
      for (const item of compose(text).set) {
        const own = drawn.get(item.letter.char) === item.letter ? drawnInk : ink;
        paintLetter(target, item, x, level, angle, color ? rgb(color) : own);
      }
    },
  };
}

/**
 * The block whose printed font a block's text should be set in: its own, while
 * its typeface is as read, or for added text the nearest one set alike.
 */
function printedLike(page: PageState, block: TextBlock): TextBlock | null {
  const same = (style: { fontFamily: string; bold: boolean; italic: boolean }) =>
    style.fontFamily === block.fontFamily && style.bold === block.bold && style.italic === block.italic;
  if (!block.isNew) return block.original && same(block.original) ? block : null;
  return (
    page.blocks
      .filter((other) => other.ocr && !other.isNew && other.original && same(other.original))
      .sort((a, b) => Math.abs(a.y - block.y) - Math.abs(b.y - block.y))[0] ?? null
  );
}

/** New words typeset in the font the picture was set in. */
function typeset(
  context: CanvasRenderingContext2D,
  page: PageState,
  block: TextBlock,
  like: TextBlock,
  print: Print,
): Lettering {
  const original = like.original!;
  const at: Print = {
    ...print,
    size: print.size * (block.fontSize / original.fontSize),
    spacing: print.spacing + (block.letterSpacing ?? 0) - (original.letterSpacing ?? 0),
  };
  const ink = block.color === original.color ? print.ink : rgb(block.color);
  const seats = block.isNew ? null : seatLines(context, page, block, print);
  const shades = block.isNew ? new Map<string, string>() : shadesOf(context, page, block, print);
  return {
    shade: (color) => shades.get(color) ?? color,
    exact: { block: seats ? { ...block, lines: seats.lines } : block, styles: seats?.styles ?? [], font: print.family.name },
    matched: print.family.name,
    measure: (text, style) => measureType(faceOf(at, style), text, at.size),
    space: measureType(faceOf(at), " ", at.size).advance + 2 * at.spacing * at.size,
    missing: () => [],
    lacksOwn: (text) => [...new Set([...text.normalize("NFC")].filter((char) => !/\s/.test(char)))],
    paint: (target, text, x, baseline, turned, color, style) =>
      paintType(target, at, text, x, baseline, (turned * Math.PI) / 180, style ?? {}, color ? rgb(color) : ink),
  };
}

/** Put one letter down: the pen at (x, baseline), the line turned by `angle` radians. */
function paintLetter(context: CanvasRenderingContext2D, { letter, x, top, scale }: Placing, penX: number, baseline: number, angle: number, ink: Rgb) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const along = x - letter.core.x * scale;
  const down = top - letter.core.y * scale;
  let originX = penX + along * cos - down * sin;
  let originY = baseline + along * sin + down * cos;
  // A whole row keeps a level letter as sharp as it was printed; along the
  // line, a quarter of a pixel matters more to its spacing than to its edges.
  if (angle === 0 && scale === 1 && letter.res === 1) {
    originX = Math.round(originX * 4) / 4;
    originY = Math.round(originY);
  }
  const w = (letter.width / letter.res) * scale;
  const h = (letter.height / letter.res) * scale;
  const xs = [0, w * cos, -h * sin, w * cos - h * sin].map((value) => originX + value);
  const ys = [0, w * sin, h * cos, w * sin + h * cos].map((value) => originY + value);
  const left = Math.max(0, Math.floor(Math.min(...xs)));
  const topEdge = Math.max(0, Math.floor(Math.min(...ys)));
  const width = Math.min(context.canvas.width, Math.ceil(Math.max(...xs))) - left;
  const height = Math.min(context.canvas.height, Math.ceil(Math.max(...ys))) - topEdge;
  if (width < 1 || height < 1) return;
  const image = context.getImageData(left, topEdge, width, height);

  /** Coverage and colour change at a picture pixel, read between bitmap pixels. */
  const read = (px: number, py: number, out: number[]) => {
    const dx = px - originX;
    const dy = py - originY;
    const u = ((dx * cos + dy * sin) / scale) * letter.res - 0.5;
    const v = ((-dx * sin + dy * cos) / scale) * letter.res - 0.5;
    const inside = (a: number, b: number) => a >= 0 && b >= 0 && a < letter.width && b < letter.height;
    out[0] += sharp(u, v, (a, b) => (inside(a, b) ? letter.alpha[b * letter.width + a] : 0));
    for (let c = 0; c < 3; c += 1) out[c + 1] += sharp(u, v, (a, b) => (inside(a, b) ? letter.delta[(b * letter.width + a) * 3 + c] : 0));
  };
  // Shrinking takes several readings per pixel, so thin strokes don't break up.
  // A bitmap made finer for a tilted line holds nothing that needs it.
  const steps = scale / letter.res < (angle !== 0 ? 0.4 : 0.75) ? 2 : 1;
  const values: Array<number[]> = [];
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width; i += 1) {
      const out = [0, 0, 0, 0];
      for (let b = 0; b < steps; b += 1) {
        for (let a = 0; a < steps; a += 1) read(left + i + (a + 0.5) / steps, topEdge + j + (b + 0.5) / steps, out);
      }
      values.push(out.map((value) => value / (steps * steps)));
    }
  }

  // The pixels as they were are right only on like paper, in like ink.
  const bare: Rgb = [0, 0, 0];
  let count = 0;
  values.forEach(([cover], i) => {
    if (cover > 0.02) return;
    for (let c = 0; c < 3; c += 1) bare[c] += image.data[i * 4 + c];
    count += 1;
  });
  const behind = count ? (bare.map((value) => value / count) as Rgb) : letter.paper;
  const copy = distance(behind, letter.paper) < 40 && distance(ink, letter.ink) < 40;
  values.forEach(([cover, ...change], i) => {
    for (let c = 0; c < 3; c += 1) {
      const at = i * 4 + c;
      image.data[at] += copy ? change[c] : cover * (ink[c] - image.data[at]);
    }
  });
  context.putImageData(image, left, topEdge);
}
