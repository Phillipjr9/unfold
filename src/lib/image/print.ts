"use client";

/**
 * The library font a picture's text was set in, when there is one: found by
 * laying it over the printed words. Then new words are typeset in it at the
 * same size, softness and colour, and the printed ones are known to the
 * fraction of a pixel.
 */
import { libraryCssName, libraryFamily, loadLibraryFace, type FontWeight, type LibraryFamily } from "@/lib/fonts/library";
import { resolveFont } from "@/lib/fonts/resolve";
import type { PageState, TextBlock, TextLine } from "@/lib/types";
import { fit, measureType, sampleOf, settle, strength, write, type Face, type Fit, type Sample } from "./calibrate";
import type { Rgb } from "./erase";
import { softened } from "./patch";

export type Print = {
  family: LibraryFamily;
  weight: FontWeight;
  italic: boolean;
  /** Font size in picture pixels, and extra space after each letter in ems. */
  size: number;
  spacing: number;
  /**
   * How the face is reshaped to pass for the print where the library has no
   * face of its own: stretched sideways, leaned, or thickened, little by little.
   */
  stretch: number;
  slant: number;
  bolden: number;
  blur: number;
  ink: Rgb;
  grain: number;
  error: number;
};

/** A word as found on the page: its style, when that is not its block's. */
export type Seated = { bold?: boolean; italic?: boolean };

/**
 * How far off a font may be and still be the print's. Small or soft lettering
 * is never matched as closely; large sharp lettering is, so there a near miss
 * is a different font that looks alike.
 */
const allowed = (size: number, blur: number) => (size < 20 ? 0.21 : size >= 28 && blur < 0.4 ? 0.13 : 0.175);

export const faceOf = (
  print: Pick<Print, "family" | "weight" | "italic" | "spacing" | "stretch" | "slant" | "bolden">,
  style: Seated = {},
): Face => {
  const weight = style.bold === undefined ? print.weight : style.bold ? 700 : 400;
  const italic = style.italic ?? print.italic;
  return {
    font: (px) => `${italic ? "italic " : ""}${weight} ${px}px "${libraryCssName(print.family)}"`,
    spacing: print.spacing,
    stretch: print.stretch,
    slant: print.slant,
    bolden: print.bolden,
  };
};

const load = (family: LibraryFamily, text: string) =>
  Promise.all(
    ([400, 700] as const).flatMap((weight) => [false, true].map((italic) => loadLibraryFace(family, weight, italic, text))),
  );

type Word = { block: TextBlock; line: TextLine; text: string; x: number; width: number; tinted?: boolean };

const wordsIn = (block: TextBlock): Word[] =>
  (block.lines ?? []).flatMap((line) =>
    (line.words ?? []).map((word, at) => ({ block, line, tinted: line.tints?.some((tint) => tint.word === at), ...word })),
  );

/** A printed word cut out of the picture, to lay a font over. */
function sampleWord(context: CanvasRenderingContext2D, page: PageState, word: Word, size: number, face: Face): Sample | null {
  const canvas = context.canvas;
  const sx = canvas.width / page.width;
  const sy = canvas.height / page.height;
  const angle = ((word.block.angle ?? 0) * Math.PI) / 180;
  const at = { x: word.x * sx, y: (word.line.baseline + Math.tan(angle) * (word.x - word.line.x)) * sy };
  const length = (word.width * sx) / Math.cos(angle);
  const reach = size * 1.6;
  const far = { x: at.x + length * Math.cos(angle), y: at.y + length * Math.sin(angle) };
  const x = Math.max(0, Math.floor(Math.min(at.x, far.x) - reach));
  const y = Math.max(0, Math.floor(Math.min(at.y, far.y) - reach));
  const width = Math.min(canvas.width, Math.ceil(Math.max(at.x, far.x) + reach)) - x;
  const height = Math.min(canvas.height, Math.ceil(Math.max(at.y, far.y) + reach)) - y;
  if (width < 2 || height < 2) return null;
  return sampleOf(context.getImageData(x, y, width, height), { x, y }, at, angle, length, size, word.text, face);
}

/** Words that say most about the font: the block's longest, and if those are few, ones set like them. */
function telling(page: PageState, block: TextBlock): Word[] {
  const useful = (words: Word[]) =>
    words.filter((word) => /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(word.text)).sort((a, b) => b.text.length - a.text.length);
  const chosen = useful(wordsIn(block)).slice(0, 5);
  const letters = () => chosen.reduce((sum, word) => sum + word.text.length, 0);
  if (chosen.length >= 4 && letters() >= 20) return chosen;
  const like = page.blocks
    .filter(
      (other) =>
        other.id !== block.id &&
        other.ocr &&
        !other.isNew &&
        other.original &&
        block.original &&
        other.original.fontFamily === block.original.fontFamily &&
        other.original.bold === block.original.bold &&
        other.original.italic === block.original.italic &&
        Math.abs(Math.log(other.original.fontSize / block.original.fontSize)) < 0.05,
    )
    .sort((a, b) => Math.abs(a.y - block.y) - Math.abs(b.y - block.y));
  for (const word of useful(like.flatMap(wordsIn).slice(0, 40))) {
    if (chosen.length >= 6 || (chosen.length >= 4 && letters() >= 20)) break;
    chosen.push(word);
  }
  return chosen.length ? chosen : wordsIn(block).slice(0, 3);
}

/**
 * The colours of a block's differently coloured words as the picture shows
 * them: soft thin strokes are read a shade off what they print as. Keyed by the
 * colour read; `print` is given where new words are typeset.
 */
export function shadesOf(context: CanvasRenderingContext2D, page: PageState, block: TextBlock, print: Print | null): Map<string, string> {
  const sums = new Map<string, number[]>();
  const face: Face = print ? faceOf(print) : { font: (px) => `${px}px sans-serif`, spacing: 0 };
  const size = print?.size ?? ((block.original?.fontSize ?? block.fontSize) * context.canvas.height) / page.height;
  for (const line of block.lines ?? []) {
    for (const { word, color } of line.tints ?? []) {
      const found = line.words?.[word];
      const sample = found && sampleWord(context, page, { block, line, ...found }, size, face);
      if (!sample) continue;
      const k = print ? strength(sample, face, size, settle(sample, face, size, print.blur), print.blur) : 1;
      // A word only partly in this colour says little about it.
      if (k < 0.7) continue;
      const weight = found.text.length;
      const sum = sums.get(color) ?? [0, 0, 0, 0];
      for (let c = 0; c < 3; c += 1) sum[c] += weight * (sample.paper[c] + Math.min(1.2, Math.max(0.85, k)) * (sample.ink[c] - sample.paper[c]));
      sum[3] += weight;
      sums.set(color, sum);
    }
  }
  const hex = (value: number) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0");
  return new Map([...sums].map(([color, [r, g, b, weight]]) => [color, `#${hex(r / weight)}${hex(g / weight)}${hex(b / weight)}`]));
}

/** How much ink the font takes against the print's, so that new letters come out as dark. */
function colourOf(samples: Sample[], own: number[], face: Face, found: Fit): Rgb {
  let ink: Rgb = [0, 0, 0];
  let count = 0;
  own.forEach((index) => {
    const sample = samples[index];
    const k = strength(sample, face, found.size, found.pens[index], found.blur);
    const weight = sample.text.length;
    ink = ink.map((value, c) => value + weight * (sample.paper[c] + Math.min(1.2, Math.max(0.85, k)) * (sample.ink[c] - sample.paper[c]))) as Rgb;
    count += weight;
  });
  return ink.map((value) => Math.min(255, Math.max(0, value / count))) as Rgb;
}

type Shaping = { stretch: number; slant: number; bolden: number };
const UNSHAPED: Shaping = { stretch: 1, slant: 0, bolden: 0 };

/**
 * How far the print leans, measured rather than searched for: the ink's
 * centre column drifts as rows go down by the shear the print was set with
 * (tops leaning right, as italic does, drift the centre right toward the
 * top). Returns the median lean across the samples, 0 when none speak.
 */
function leanOf(samples: Sample[]): number {
  const estimates: number[] = [];
  for (const sample of samples) {
    const { cover, width, height } = sample;
    const rows: Array<[number, number, number]> = [];
    for (let y = 0; y < height; y += 1) {
      let mass = 0;
      let weighted = 0;
      for (let x = 0; x < width; x += 1) {
        const ink = cover[y * width + x];
        mass += ink;
        weighted += ink * x;
      }
      if (mass > 2) rows.push([y, weighted / mass, mass]);
    }
    if (rows.length < 5) continue;
    let sw = 0;
    let sy = 0;
    let sc = 0;
    let syy = 0;
    let syc = 0;
    for (const [y, cx, mass] of rows) {
      sw += mass;
      sy += mass * y;
      sc += mass * cx;
      syy += mass * y * y;
      syc += mass * y * cx;
    }
    const denom = sw * syy - sy * sy;
    if (denom <= 0) continue;
    // Centre columns follow cx = a - slant * y under a shear about the
    // baseline, so the fitted slope's negation is the lean.
    estimates.push(-((sw * syc - sy * sc) / denom));
  }
  if (estimates.length === 0) return 0;
  estimates.sort((a, b) => a - b);
  return estimates[estimates.length >> 1];
}

async function identify(context: CanvasRenderingContext2D, page: PageState, block: TextBlock): Promise<Print | null> {
  const original = block.original;
  if (!original || !block.lines?.some((line) => line.words?.length)) return null;
  const read = resolveFont({ ...block, ...original }, block.originalText, []).faces[0];
  if (read.type !== "library") return null;
  const guess = original.fontSize * (context.canvas.height / page.height);
  if (guess < 7) return null;
  const words = telling(page, block);
  const spacing = original.letterSpacing ?? 0;

  type Trial = {
    base: { family: LibraryFamily; weight: FontWeight; italic: boolean; spacing: number };
    shaping: Shaping;
    found: Fit;
    samples: Sample[];
    own: number[];
  };
  const trial = (base: Trial["base"], shaping: Shaping): Trial | null => {
    const face = faceOf({ ...base, ...shaping });
    const taken = words.flatMap((word) => {
      const sample = sampleWord(context, page, word, guess, face);
      return sample ? [{ sample, own: word.block.id === block.id && !word.tinted }] : [];
    });
    if (taken.length === 0) return null;
    const samples = taken.map((each) => each.sample);
    // Words borrowed from blocks set alike, or printed in another colour, say
    // what the font is but not what colour this block is.
    const own = taken.flatMap((each, index) => (each.own ? [index] : []));
    return { base, shaping, found: fit(samples, face, guess), samples, own };
  };

  const finish = (chosen: Trial): Print => {
    const { base, shaping, found, samples, own } = chosen;
    return {
      ...base,
      ...shaping,
      size: found.size,
      blur: found.blur,
      error: found.error,
      ink: own.length
        ? colourOf(samples, own, faceOf({ ...base, ...shaping }), found)
        : ([1, 3, 5].map((at) => parseInt(original.color.slice(at, at + 2), 16)) as Rgb),
      grain: samples.reduce((sum, sample) => sum + sample.grain, 0) / samples.length,
    };
  };

  /**
   * Where no library face is the print's, reshape the closest one toward it:
   * stretched or squeezed sideways, leaned a little, or thickened — each step
   * only kept while the letters lie closer over the print.
   */
  const reshaped = (start: Trial): Trial => {
    let current = start;
    // Hard-sheared print sits far from upright, past where small steps
    // improve the fit by enough to be kept one at a time. Jump straight to
    // the lean the print itself measures, then let the steps below refine.
    const seededSlant = Math.min(0.35, Math.max(-0.35, leanOf(current.samples)));
    if (Math.abs(seededSlant - current.shaping.slant) > 0.02) {
      const seeded = trial(current.base, { ...current.shaping, slant: seededSlant });
      if (seeded && seeded.found.error < current.found.error - 0.002) current = seeded;
    }
    const moves: Array<[number, number, number]> = [
      [0.94, 0, 0],
      [1.06, 0, 0],
      [1, 0.1, 0],
      [1, -0.1, 0],
      [1, 0.05, 0],
      [1, -0.05, 0],
      [1, 0, 0.012],
      [1, 0, 0.024],
    ];
    for (let round = 0; round < 6 && current.found.error >= 0.04; round += 1) {
      let moved = false;
      for (const [stretchBy, slantBy, boldenBy] of moves) {
        const shaping: Shaping = {
          stretch: Math.min(1.35, Math.max(0.72, current.shaping.stretch * stretchBy)),
          slant: Math.min(0.35, Math.max(-0.35, current.shaping.slant + slantBy)),
          bolden: Math.min(0.05, Math.max(0, current.shaping.bolden + boldenBy)),
        };
        if (
          shaping.stretch === current.shaping.stretch &&
          shaping.slant === current.shaping.slant &&
          shaping.bolden === current.shaping.bolden
        )
          continue;
        const next = trial(current.base, shaping);
        if (next && next.found.error < current.found.error - 0.002) {
          current = next;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return current;
  };

  // The face the matcher settled on first; failing it, the other faces it
  // found plausible for these very words, then the others the page uses.
  const families = [
    read.family,
    ...(original.candidates ?? []).map((id) => libraryFamily(id)),
    ...page.blocks
      .filter((other) => other.ocr && other.original && other.original.fontFamily !== original.fontFamily)
      .map((other) => libraryFamily(other.original!.fontFamily)),
  ].filter((family): family is LibraryFamily => family !== null);
  const state: { best: Trial | null } = { best: null };
  const consider = (candidate: Trial | null) => {
    if (candidate && (!state.best || candidate.found.error < state.best.found.error)) state.best = candidate;
  };
  const settled = () =>
    state.best && state.best.found.error < allowed(state.best.found.size, state.best.found.blur) ? state.best : null;

  for (const family of [...new Map(families.map((each) => [each.id, each])).values()].slice(0, 5)) {
    await load(family, words.map((word) => word.text).join(""));
    // The settled weight first; failing it, the other. Tracking is only
    // estimated, so tracked text tries a little to either side.
    for (const weight of [read.weight, read.weight === 700 ? 400 : 700] as FontWeight[]) {
      let least = Infinity;
      for (const extra of spacing ? [0, -0.012, 0.012] : [0]) {
        const tried = trial({ family, weight, italic: read.italic, spacing: spacing + extra }, UNSHAPED);
        consider(tried);
        if (tried) least = Math.min(least, tried.found.error);
        if (least > 0.4) break;
      }
      const fit = settled();
      if (fit) {
        // Even a face that fits may sit visibly off the print; reshape it
        // toward the print while that plainly helps.
        const better = fit.found.error >= 0.055 ? reshaped(fit) : fit;
        return finish(better.found.error < fit.found.error ? better : fit);
      }
    }
  }
  // Nothing in the library is this face. The closest of them, reshaped toward
  // the print, still stands closer than an unrelated font set plain.
  if (!state.best) return null;
  // Reshaping is tried before judging, since a face that fits nowhere plain may fit well stretched, leaned or thickened.
  const better =
    state.best.found.error >= 0.04 && state.best.found.error < 0.7 ? reshaped(state.best) : state.best;
  const chosen = better.found.error < state.best.found.error ? better : state.best;
  return chosen.found.error < 0.32 ? finish(chosen) : null;
}

const identified = new WeakMap<object, Map<string, Promise<Print | null>>>();

/**
 * The font a block was printed in, read from the picture on `context`, which
 * must not have been painted on yet. `picture` identifies it between calls.
 */
export function printOf(context: CanvasRenderingContext2D, picture: object, page: PageState, block: TextBlock): Promise<Print | null> {
  let known = identified.get(picture);
  if (!known) identified.set(picture, (known = new Map()));
  const key = `${block.id}@${context.canvas.width}`;
  let print = known.get(key);
  if (!print) known.set(key, (print = identify(context, page, block)));
  return print;
}

const seated = new WeakMap<Print, { lines: TextLine[]; styles: Seated[] }>();

/**
 * A block's printed lines with each word, and each baseline, where the font
 * says it is, and the style of each word that differs from the block's.
 */
export function seatLines(context: CanvasRenderingContext2D, page: PageState, block: TextBlock, print: Print) {
  let known = seated.get(print);
  if (known) return known;
  const canvas = context.canvas;
  const sx = canvas.width / page.width;
  const sy = canvas.height / page.height;
  const angle = ((block.angle ?? 0) * Math.PI) / 180;
  const styles: Seated[] = [];
  const lines = (block.lines ?? []).map((line) => {
    const drops: number[] = [];
    const words = (line.words ?? []).map((word) => {
      const at = { block, line, ...word };
      const tried = (style: Seated) => {
        const face = faceOf(print, style);
        const sample = sampleWord(context, page, at, print.size, face);
        return sample ? { sample, pen: settle(sample, face, print.size, print.blur), face } : null;
      };
      let style: Seated = {};
      let best = tried(style);
      // A word in bold or italic among others looks like nothing in the block's own style.
      if (best && best.pen.error > Math.max(0.12, print.error * 1.4)) {
        for (const other of [{ bold: print.weight !== 700 }, { italic: !print.italic }]) {
          const next = tried(other);
          if (next && next.pen.error < best.pen.error * 0.7) [best, style] = [next, other];
        }
      }
      styles.push(style);
      // Misread, or set some other way: the word stays where it was read.
      if (!best || best.pen.error > 0.4) return word;
      const { pen, face } = best;
      const ink = measureType(face, word.text, print.size);
      // How far this word's baseline is from the line's. A level one is on a whole pixel.
      drops.push(angle === 0 ? Math.round(line.baseline * sy) - line.baseline * sy + pen.dy : pen.dy / Math.cos(angle));
      const x = word.x + (pen.dx * Math.cos(angle) - pen.dy * Math.sin(angle)) / sx;
      return { ...word, x, width: ((ink.left + ink.right) * Math.cos(angle)) / sx };
    });
    if (!words.length) return line;
    const sorted = [...drops].sort((a, b) => a - b);
    const drop = sorted.length ? sorted[sorted.length >> 1] / sy : 0;
    const moved = words[0].x - line.x;
    const end = words[words.length - 1];
    return {
      ...line,
      words,
      x: words[0].x,
      width: end.x + end.width - words[0].x,
      baseline: line.baseline + Math.tan(angle) * moved + drop,
    };
  });
  known = { lines, styles };
  seated.set(print, known);
  return known;
}

/** A small, fixed unevenness for each pixel, so that new ink is grained like the old. */
const speckle = (x: number, y: number) => {
  const value = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
};

/** Typeset onto the picture with the pen at (x, baseline), turned by `angle` radians. */
export function paintType(
  context: CanvasRenderingContext2D,
  print: Print,
  text: string,
  x: number,
  baseline: number,
  angle: number,
  style: Seated,
  ink: Rgb,
): void {
  const face = faceOf(print, style);
  const { size, blur } = print;
  const measured = measureType(face, text, size);
  const margin = Math.ceil(blur * 3) + 3;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners = [
    [-measured.left, -Math.max(measured.ascent, size)],
    [measured.right, -Math.max(measured.ascent, size)],
    [-measured.left, Math.max(measured.descent, size * 0.3)],
    [measured.right, Math.max(measured.descent, size * 0.3)],
  ].map(([u, v]) => [x + u * cos - v * sin, baseline + u * sin + v * cos]);
  const left = Math.floor(Math.min(...corners.map((c) => c[0]))) - margin;
  const top = Math.floor(Math.min(...corners.map((c) => c[1]))) - margin;
  const width = Math.ceil(Math.max(...corners.map((c) => c[0]))) + margin - left;
  const height = Math.ceil(Math.max(...corners.map((c) => c[1]))) + margin - top;
  if (width < 1 || height < 1 || width > 20000 || height > 20000) return;

  const sheet = document.createElement("canvas");
  sheet.width = width;
  sheet.height = height;
  const draft = sheet.getContext("2d", { willReadFrequently: true })!;
  draft.translate(x - left, baseline - top);
  draft.rotate(angle);
  draft.fillStyle = "#000000";
  write(draft, text, 0, 0, size, face);
  const pixels = draft.getImageData(0, 0, width, height).data;
  let cover: Float32Array = new Float32Array(width * height);
  for (let i = 0; i < cover.length; i += 1) cover[i] = pixels[i * 4 + 3] / 255;
  if (blur > 0) cover = softened(cover, width, height, blur);

  const x0 = Math.max(0, left);
  const y0 = Math.max(0, top);
  const x1 = Math.min(context.canvas.width, left + width);
  const y1 = Math.min(context.canvas.height, top + height);
  if (x1 <= x0 || y1 <= y0) return;
  const image = context.getImageData(x0, y0, x1 - x0, y1 - y0);
  const grain = print.grain > 1 ? print.grain * 1.5 : 0;
  for (let j = y0; j < y1; j += 1) {
    for (let i = x0; i < x1; i += 1) {
      const covered = cover[(j - top) * width + i - left];
      if (covered <= 0.004) continue;
      const at = ((j - y0) * (x1 - x0) + i - x0) * 4;
      const noise = grain ? speckle(i, j) * grain : 0;
      for (let c = 0; c < 3; c += 1) image.data[at + c] += covered * (ink[c] + noise - image.data[at + c]);
    }
  }
  context.putImageData(image, x0, y0);
}
