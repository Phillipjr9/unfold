"use client";

/**
 * Whether a font is the one a picture's words were set in: drawn over them at
 * the right size and place, its letters should all but vanish into the print.
 * Where they do, new words typeset in it are the ones the original software
 * would have set.
 */
import type { Rgb } from "./erase";
import { coloursOf, patchOf, softened } from "./patch";

/** A printed word's ink, turned level, with where its pen ought to be. */
export type Sample = {
  text: string;
  /** Ink coverage, 0 to 1, `res` pixels to each picture pixel. */
  cover: Float32Array;
  width: number;
  height: number;
  res: number;
  /** The expected pen position, and where the word's ink was read to end, in picture pixels. */
  x: number;
  y: number;
  end: number;
  /** How wide the ink was read to be, and how wide the font's would be at the size guessed. */
  span: number;
  typed: number;
  ink: Rgb;
  paper: Rgb;
  /** How grainy the paper is: the usual difference from its colour. */
  grain: number;
};

export type Face = {
  /** The CSS font at a size in pixels. */
  font: (px: number) => string;
  /** Added after every letter, in ems. */
  spacing: number;
  /** Letters stretched sideways by this much (1 as the font sets them). */
  stretch?: number;
  /** Extra lean, as a shear: positive leans the tops right, as italic does. */
  slant?: number;
  /** Extra stroke weight in ems, where the print is heavier than the face. */
  bolden?: number;
};

/** A pen's place, measured from where it was expected, and how well the print is covered there. */
export type Pen = { dx: number; dy: number; error: number };

export type Fit = {
  /** Font size in picture pixels. */
  size: number;
  /** How soft the print is, as a Gaussian blur in picture pixels. */
  blur: number;
  /** How far the letters are from the print: 0 on top of them, 1 nowhere near. */
  error: number;
  pens: Pen[];
};

let pen: CanvasRenderingContext2D | null = null;

function canvas(width: number, height: number): CanvasRenderingContext2D {
  pen ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  pen.canvas.width = width;
  pen.canvas.height = height;
  return pen;
}

/** A word's advance and ink, at a size in pixels. */
export function measureType(face: Face, text: string, size: number) {
  const context = canvas(1, 1);
  // Measured large and scaled down, so that nothing is rounded to whole pixels.
  context.font = face.font(1000);
  context.fontKerning = "normal";
  const metrics = context.measureText(text);
  const unit = size / 1000;
  const spaced = face.spacing * size * Math.max(0, [...text].length - 1);
  const stretch = face.stretch ?? 1;
  const slant = face.slant ?? 0;
  const bolden = (face.bolden ?? 0) * size;
  return {
    advance: (metrics.width * unit + spaced) * stretch,
    left: metrics.actualBoundingBoxLeft * unit * stretch - slant * metrics.actualBoundingBoxDescent * unit - bolden,
    right:
      (metrics.actualBoundingBoxRight * unit + spaced) * stretch + slant * metrics.actualBoundingBoxAscent * unit + bolden,
    ascent: metrics.actualBoundingBoxAscent * unit + bolden,
    descent: metrics.actualBoundingBoxDescent * unit + bolden,
  };
}

/** Text drawn with its pen at (x, y), letter by letter when it is tracked. */
export function write(context: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, face: Face) {
  context.font = face.font(size);
  context.fontKerning = "normal";
  const stretch = face.stretch ?? 1;
  const slant = face.slant ?? 0;
  const bolden = face.bolden ?? 0;
  context.save();
  if (stretch !== 1 || slant !== 0) {
    // Stretch and lean the whole run about its pen, as the print was set.
    context.translate(x, y);
    context.transform(1, 0, -slant, 1, 0, 0);
    context.transform(stretch, 0, 0, 1, 0, 0);
    context.translate(-x, -y);
  }
  const paint = (stroke: boolean) => {
    if (face.spacing === 0) {
      if (stroke) context.strokeText(text, x, y);
      else context.fillText(text, x, y);
      return;
    }
    let before = "";
    [...text].forEach((char, index) => {
      const at = x + context.measureText(before).width + index * face.spacing * size;
      if (stroke) context.strokeText(char, at, y);
      else context.fillText(char, at, y);
      before += char;
    });
  };
  paint(false);
  if (bolden > 0) {
    // Thicken by stroking the outline, as a heavier cut of the face would.
    context.strokeStyle = context.fillStyle;
    context.lineJoin = "round";
    context.lineWidth = bolden * size * 2;
    paint(true);
  }
  context.restore();
}

/** A printed word as a sample: `at` is the point on the baseline where its ink was read to start. */
export function sampleOf(
  region: ImageData,
  origin: { x: number; y: number },
  at: { x: number; y: number },
  angle: number,
  length: number,
  size: number,
  text: string,
  face: Face,
): Sample | null {
  const patch = patchOf(region, origin, at, angle, length, size);
  const colours = coloursOf(patch);
  if (!colours) return null;
  const { ink, paper } = colours;
  const { data, width, height, res, pad, asc } = patch;
  const axis = [ink[0] - paper[0], ink[1] - paper[1], ink[2] - paper[2]];
  const norm = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2 || 1;
  const cover = new Float32Array(width * height);
  let grain = 0;
  let bare = 0;
  for (let i = 0; i < cover.length; i += 1) {
    let along = 0;
    for (let c = 0; c < 3; c += 1) along += (data[i * 3 + c] - paper[c]) * axis[c];
    const value = along / norm;
    cover[i] = Math.min(1, Math.max(0, value));
    if (Math.abs(value) < 0.12) {
      grain += Math.abs(data[i * 3 + 1] - paper[1]);
      bare += 1;
    }
  }
  // For a level word the patch starts on a whole pixel; the baseline is one too.
  const fraction = angle === 0 ? at.x - Math.floor(at.x) : 0;
  const measured = measureType(face, text, size);
  const lead = measured.left;
  return {
    text,
    cover,
    width,
    height,
    res,
    x: pad + fraction + lead,
    y: asc,
    end: pad + fraction + length,
    span: length,
    typed: measured.left + measured.right,
    ink,
    paper,
    grain: bare ? grain / bare : 0,
  };
}

/** The font drawn over a sample at one size and place, as coverage. */
function drawn(sample: Sample, face: Face, size: number, dx: number, dy: number, window: Window): Float32Array {
  const { width, height, res } = sample;
  const context = canvas(width, height);
  context.fillStyle = "#000000";
  write(context, sample.text, (sample.x + dx) * res, (sample.y + dy) * res, size * res, face);
  const pixels = context.getImageData(window.left, window.top, window.width, window.height).data;
  const cover = new Float32Array(window.width * window.height);
  for (let i = 0; i < cover.length; i += 1) cover[i] = pixels[i * 4 + 3] / 255;
  return cover;
}

type Window = { left: number; top: number; width: number; height: number };

/** The same stretch of the print for every try, so that tries compare fairly. */
function windowOf({ x, y, end, width, height, res }: Sample, size: number): Window {
  const left = Math.max(0, Math.floor((x - 2) * res));
  const top = Math.max(0, Math.floor((y - size * 0.95) * res));
  return {
    left,
    top,
    width: Math.max(1, Math.min(width, Math.ceil((end + 2) * res)) - left),
    height: Math.max(1, Math.min(height, Math.ceil((y + size * 0.3) * res)) - top),
  };
}

/** The share of a letter that must be solid for its inside to speak for its colour. */
const SOLID = 0.3;

/**
 * How much of the font's ink it takes to make the print's: 1 where they are as
 * dark as each other. Strokes wide enough to be solid inside show that there;
 * their edges only say how soft the print is, or how nearly the font lines up.
 * Thin ones are judged whole.
 */
export function strength(sample: Sample, face: Face, size: number, pen: Pen, blur: number): number {
  const window = windowOf(sample, size);
  let made = drawn(sample, face, size, pen.dx, pen.dy, window);
  if (blur > 0) made = softened(made, window.width, window.height, blur * sample.res);
  let both = 0;
  let square = 0;
  let count = 0;
  const inside: number[] = [];
  for (let y = 0; y < window.height; y += 1) {
    for (let x = 0; x < window.width; x += 1) {
      const ink = made[y * window.width + x];
      if (ink < 0.5) continue;
      const cover = sample.cover[(y + window.top) * sample.width + x + window.left];
      both += ink * cover;
      square += ink * ink;
      count += 1;
      if (ink >= 0.98) inside.push(cover);
    }
  }
  // The middle value, so that the odd edge a near fit leaves inside doesn't count.
  if (inside.length > count * SOLID) return inside.sort((a, b) => a - b)[inside.length >> 1];
  return square > 0 ? both / square : 1;
}

/** How far a sample's print is from the font at one size, place and softness. */
function off(sample: Sample, face: Face, size: number, dx: number, dy: number, blur: number): number {
  const window = windowOf(sample, size);
  let made = drawn(sample, face, size, dx, dy, window);
  if (blur > 0) made = softened(made, window.width, window.height, blur * sample.res);
  let apart = 0;
  let either = 0;
  for (let y = 0; y < window.height; y += 1) {
    for (let x = 0; x < window.width; x += 1) {
      const print = sample.cover[(y + window.top) * sample.width + x + window.left];
      const ink = made[y * window.width + x];
      apart += Math.abs(print - ink);
      either += Math.max(print, ink);
    }
  }
  return either > 0 ? apart / either : 1;
}

/** The shift of `made` that lays it best over `print`, in steps of one, within `reach`. */
function shiftOf(print: Float32Array, made: Float32Array, reach: number): number {
  let best = 0;
  let most = -Infinity;
  for (let shift = -reach; shift <= reach; shift += 1) {
    let sum = 0;
    for (let i = Math.max(0, shift); i < Math.min(print.length, made.length + shift); i += 1) sum += print[i] * made[i - shift];
    if (sum > most) {
      most = sum;
      best = shift;
    }
  }
  return best;
}

/** The best place for a sample's pen near `from`, trying steps of `step` out to `reach`. */
export function seat(
  sample: Sample,
  face: Face,
  size: number,
  blur: number,
  from: { dx: number; dy: number },
  reach: number,
  step: number,
  rows = 0,
): Pen {
  // Level baselines sit on whole pixels; a tilted one can fall anywhere.
  const down = sample.res === 1 ? 1 : 0.5;
  let best: Pen = { dx: from.dx, dy: from.dy, error: Infinity };
  for (let j = -rows; j <= rows; j += 1) {
    for (let i = -Math.round(reach / step); i <= Math.round(reach / step); i += 1) {
      const dx = from.dx + i * step;
      const dy = from.dy + j * down;
      const error = off(sample, face, size, dx, dy, blur);
      if (error < best.error) best = { dx, dy, error };
    }
  }
  return best;
}

/** A word's pen: roughly where its ink's columns and rows line up with the print's, then exactly. */
export function settle(sample: Sample, face: Face, size: number, blur: number): Pen {
  const { res } = sample;
  const window = windowOf(sample, size);
  const made = drawn(sample, face, size, 0, 0, window);
  const columns = [new Float32Array(window.width), new Float32Array(window.width)];
  const rows = [new Float32Array(window.height), new Float32Array(window.height)];
  for (let y = 0; y < window.height; y += 1) {
    for (let x = 0; x < window.width; x += 1) {
      const print = sample.cover[(y + window.top) * sample.width + x + window.left];
      const ink = made[y * window.width + x];
      columns[0][x] += print;
      columns[1][x] += ink;
      rows[0][y] += print;
      rows[1][y] += ink;
    }
  }
  const reach = Math.ceil(Math.max(3, size * 0.08) * res);
  const dx = shiftOf(columns[0], columns[1], reach) / res;
  const dy = shiftOf(rows[0], rows[1], reach) / res;
  const near = seat(sample, face, size, blur, { dx, dy }, 1, 0.5, 1);
  return seat(sample, face, size, blur, near, 0.25, 0.25, 0);
}

/**
 * The words' usual error, leaving out the worst third: a word in another style,
 * or misread, says nothing about the font.
 */
function usual(pens: Pen[], samples: Sample[]) {
  const kept = pens
    .map((pen, index) => ({ error: pen.error, weight: [...samples[index].text].length }))
    .sort((a, b) => a.error - b.error)
    .slice(0, Math.ceil((pens.length * 2) / 3));
  return kept.reduce((sum, k) => sum + k.error * k.weight, 0) / kept.reduce((sum, k) => sum + k.weight, 0);
}

/**
 * The size, softness and pen positions that lay `face` best over the samples.
 * `guess` is the size as the text was read, which is only an estimate.
 */
export function fit(samples: Sample[], face: Face, guess: number): Fit {
  // The words' widths as read put the size within a percent or so of right.
  const ratios = samples.map((sample) => sample.span / sample.typed).sort((a, b) => a - b);
  let size = guess * Math.min(1.1, Math.max(0.9, ratios[ratios.length >> 1]));
  let pens = samples.map((sample) => settle(sample, face, size, 0));
  let error = usual(pens, samples);
  // A font that is nowhere near stays nowhere near.
  if (error < 0.75) {
    for (const step of [0.015, 0.006, 0.0025]) {
      for (let moved = true, tries = 0; moved && tries < 3; tries += 1) {
        moved = false;
        for (const next of [size * (1 - step), size * (1 + step)]) {
          const trial = samples.map((sample, i) => seat(sample, face, next, 0, pens[i], 0.5, 0.25));
          const value = usual(trial, samples);
          if (value < error - 0.001) {
            [size, pens, error, moved] = [next, trial, value, true];
            break;
          }
        }
      }
    }
  }
  let blur = 0;
  for (const next of [0.3, 0.5, 0.7, 0.95]) {
    const trial = samples.map((sample, i) => seat(sample, face, size, next, pens[i], 0.25, 0.25));
    const value = usual(trial, samples);
    if (value >= error) break;
    [blur, pens, error] = [next, trial, value];
  }
  return { size, blur, error, pens };
}
