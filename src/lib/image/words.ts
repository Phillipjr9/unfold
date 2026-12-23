/**
 * Where each word's ink really is. Recognition's word boxes can run into their
 * neighbours, which would spoil both font matching and editing, so the gaps
 * between words are found in the ink itself.
 */
import type { Rgb } from "./erase";
import type { Box, Pixels } from "./inkmap";

type Span = [start: number, end: number];

/**
 * Pick the gaps that separate the words: wide ones, near where the letter
 * counts say a word should end. Returns gap indexes in order.
 */
function separators(gaps: Span[], expected: number[], height: number): number[] {
  const worth = (word: number, gap: Span) =>
    (gap[1] - gap[0]) / height - (0.15 * Math.abs((gap[0] + gap[1]) / 2 - expected[word])) / height;
  const best = expected.map(() => new Array<number>(gaps.length).fill(-Infinity));
  const from = expected.map(() => new Array<number>(gaps.length).fill(-1));
  for (let word = 0; word < expected.length; word += 1) {
    let top = word === 0 ? 0 : -Infinity;
    let at = -1;
    for (let gap = 0; gap < gaps.length; gap += 1) {
      if (word > 0 && gap > 0 && best[word - 1][gap - 1] > top) {
        top = best[word - 1][gap - 1];
        at = gap - 1;
      }
      if (top === -Infinity) continue;
      best[word][gap] = top + worth(word, gaps[gap]);
      from[word][gap] = at;
    }
  }
  const last = expected.length - 1;
  let gap = best[last].indexOf(Math.max(...best[last]));
  const chosen = new Array<number>(expected.length);
  for (let word = last; word >= 0; word -= 1) {
    chosen[word] = gap;
    gap = from[word][gap];
  }
  return chosen;
}

/** Boxes around the ink of each word on a line, or null if they can't be told apart. */
export function wordBoxes(
  pixels: Pixels,
  words: Array<{ text: string; box: Box }>,
  line: Box,
  ink: Rgb,
  paper: Rgb,
): Box[] | null {
  const height = line.y1 - line.y0;
  const x0 = Math.max(0, Math.floor(line.x0 - height * 0.3));
  const x1 = Math.min(pixels.width, Math.ceil(line.x1 + height * 0.3));
  const y0 = Math.max(0, line.y0 - 1);
  const y1 = Math.min(pixels.height, line.y1 + 1);
  const width = x1 - x0;
  const tall = y1 - y0;
  if (width < 2 || tall < 4) return null;

  const axis: Rgb = [ink[0] - paper[0], ink[1] - paper[1], ink[2] - paper[2]];
  const length = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2 || 1;
  const mask = new Uint8Array(width * tall);
  for (let y = 0; y < tall; y += 1) {
    let inked = 0;
    for (let x = 0; x < width; x += 1) {
      const i = ((y0 + y) * pixels.width + x0 + x) * 4;
      const t =
        ((pixels.data[i] - paper[0]) * axis[0] +
          (pixels.data[i + 1] - paper[1]) * axis[1] +
          (pixels.data[i + 2] - paper[2]) * axis[2]) /
        length;
      if (t > 0.4) {
        mask[y * width + x] = 1;
        inked += 1;
      }
    }
    // A row inked nearly end to end is a rule or an underline, not lettering.
    if (inked > width * 0.8) mask.fill(0, y * width, (y + 1) * width);
  }

  const runs: Span[] = [];
  for (let x = 0; x < width; x += 1) {
    let used = false;
    for (let y = 0; y < tall && !used; y += 1) used = mask[y * width + x] === 1;
    if (!used) continue;
    const run = runs[runs.length - 1];
    if (run && run[1] === x) run[1] = x + 1;
    else runs.push([x, x + 1]);
  }
  // Anything wholly outside the line is a neighbour's.
  const own = runs.filter((run) => run[1] > line.x0 - x0 - 2 && run[0] < line.x1 - x0 + 2);
  if (own.length === 0 || own.length < words.length) return null;

  const start = own[0][0];
  const end = own[own.length - 1][1];
  const gaps = own.slice(1).map((run, i): Span => [own[i][1], run[0]]);
  const letters = words.reduce((sum, word) => sum + word.text.length, words.length - 1);
  let used = 0;
  const expected = words.slice(0, -1).map((word, i) => {
    used += word.text.length + 1;
    const byLetters = start + ((used - 0.5) / letters) * (end - start);
    const next = words[i + 1].box;
    // Recognition's own estimate helps when its boxes don't run into each other.
    return word.box.x1 <= next.x0 + 2 ? (byLetters + (word.box.x1 + next.x0) / 2 - x0) / 2 : byLetters;
  });
  const chosen = expected.length > 0 ? separators(gaps, expected, height) : [];
  const edges = [start, ...chosen.flatMap((gap) => gaps[gap]), end];

  return words.map((word, index) => {
    const left = edges[index * 2];
    const right = edges[index * 2 + 1];
    let top = tall;
    let bottom = 0;
    for (let y = 0; y < tall; y += 1) {
      for (let x = left; x < right; x += 1) {
        if (!mask[y * width + x]) continue;
        top = Math.min(top, y);
        bottom = y + 1;
        break;
      }
    }
    if (bottom <= top) return word.box;
    return { x0: x0 + left, y0: y0 + top, x1: x0 + right, y1: y0 + bottom };
  });
}

/**
 * The row a line of lettering stands on, read from the print: where the ink
 * across it falls away, to a fraction of a pixel. Recognition's boxes and a
 * font's proportions only place it to a pixel or so, which shows when a word
 * moves from one line to the next. Looks no further than `reach` from `about`,
 * stops short of any rule at `rule`, and is null if no edge is clear enough.
 */
export function footing(
  pixels: Pixels,
  line: Box,
  about: number,
  reach: number,
  ink: Rgb,
  paper: Rgb,
  rule = Infinity,
): number | null {
  const x0 = Math.max(0, Math.floor(line.x0));
  const x1 = Math.min(pixels.width, Math.ceil(line.x1));
  const width = x1 - x0;
  const from = Math.max(0, Math.floor(about - reach) - 2);
  // A rule taken away leaves a faint edge just above where it was.
  const to = Math.min(pixels.height, Math.ceil(about + reach) + 4, Math.floor(rule) - 1);
  const axis: Rgb = [ink[0] - paper[0], ink[1] - paper[1], ink[2] - paper[2]];
  const length = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2 || 1;

  /** How much ink each row holds, down to anything drawn across the whole line. */
  const rows: number[] = [];
  for (let y = from; y < to; y += 1) {
    let sum = 0;
    let solid = 0;
    let touched = 0;
    for (let x = x0; x < x1; x += 1) {
      const i = (y * pixels.width + x) * 4;
      const t =
        ((pixels.data[i] - paper[0]) * axis[0] +
          (pixels.data[i + 1] - paper[1]) * axis[1] +
          (pixels.data[i + 2] - paper[2]) * axis[2]) /
        length;
      sum += Math.min(1, Math.max(0, t));
      if (t > 0.5) solid += 1;
      if (t > 0.2) touched += 1;
    }
    if (solid > width * 0.8 || touched > width * 0.9) break;
    rows.push(sum);
  }

  // The lowest strong fall: signs that float, a plus say, end higher up.
  const falls = rows.slice(0, -1).map((value, i) => value - rows[i + 1]);
  const steepest = Math.max(0, ...falls.slice(1));
  const at = falls.findLastIndex((fall, i) => i > 0 && fall >= steepest * 0.5);
  if (steepest <= 0 || at < 0) return null;
  // The body of the letters over the fall, which blur spreads across rows.
  const above = Math.max(rows[at - 2] ?? 0, rows[at - 1], rows[at]);
  const below = Math.min(...rows.slice(at + 1, at + 4));
  // Soft print falls away over a few rows, but it does fall nearly to nothing.
  if (below > above * 0.4 || falls[at] < (above - below) * 0.2 || above < width * 0.05) return null;
  const half = (above + below) / 2;
  for (let row = at - 1; row <= at + 1 && row + 1 < rows.length; row += 1) {
    if (rows[row] < half || rows[row + 1] >= half) continue;
    const found = from + row + 0.5 + (rows[row] - half) / (rows[row] - rows[row + 1]);
    return Math.abs(found - about) <= reach ? found : null;
  }
  return null;
}
