/**
 * Line breaking and placement shared by the editor and the exports, so what is
 * on screen is what comes out.
 */
import { clamp, coverBleed } from "@/lib/format";
import type { PageState, TextBlock, TextLine } from "@/lib/types";

/**
 * Whether each printed line of a block stands by itself, as a heading or the
 * rows of an address do, rather than wrapping as a paragraph.
 */
function standsAlone(block: TextBlock): boolean {
  if (!block.lines?.length) return block.height < block.fontSize * 1.8 && !block.text.includes("\n");
  return block.originalText.split("\n").length >= block.lines.length;
}

/** The page's side margin, read off where its text starts and ends. */
function marginOf(page: PageState): number {
  const printed = page.blocks.filter((block) => !block.isNew && block.originalText.trim());
  const nearest = Math.min(...printed.map((block) => Math.min(block.x, page.width - block.x - block.width)));
  return clamp(nearest, 0, page.width * 0.12);
}

/** How far text between `top` and `bottom` may run before the margin or a neighbour. */
function reach(block: TextBlock, page: PageState, top: number, bottom: number) {
  const margin = marginOf(page);
  const gap = block.fontSize * 0.5;
  let left = Math.min(margin, block.x);
  let right = Math.max(page.width - margin, block.x + block.width);
  for (const other of page.blocks) {
    if (other.id === block.id || !other.text.trim()) continue;
    // Only neighbours on the same row are in the way.
    if (other.y + other.height <= top || other.y >= bottom) continue;
    if (other.x >= block.x + block.width - 1) right = Math.min(right, other.x - gap);
    else if (other.x + other.width <= block.x + 1) left = Math.max(left, other.x + other.width + gap);
  }
  return { left, right };
}

/**
 * The box text wraps in. A block's width is its exact printed width, so allow a
 * little slack, and let a heading or label run on into empty space rather than
 * wrap onto whatever is underneath.
 */
export function textBox(block: TextBlock, page: PageState): { x: number; width: number } {
  if (block.isNew) return { x: block.x, width: block.width };
  const slack = block.fontSize * 0.35;
  const x = block.align === "center" ? block.x - slack / 2 : block.align === "right" ? block.x - slack : block.x;
  const width = block.width + slack;
  if (!standsAlone(block)) return { x, width };

  const { left, right } = reach(block, page, block.y + block.height * 0.3, block.y + block.height * 0.7);
  if (block.align === "center") {
    const middle = block.x + block.width / 2;
    const half = Math.max(width / 2, Math.min(middle - left, right - middle));
    return { x: middle - half, width: half * 2 };
  }
  if (block.align === "right") {
    const start = Math.min(x, left);
    return { x: start, width: block.x + block.width - start };
  }
  return { x, width: Math.max(width, right - x) };
}

/**
 * Where the first line sits. Text that replaces something stays on the printed
 * baseline; added text sits where CSS puts it in its line box. `ascent` and
 * `descent` are fractions of the font size.
 */
export function firstBaseline(block: TextBlock, ascent: number, descent: number): number {
  if (!block.isNew) {
    return block.lines?.[0]?.baseline ?? block.y + (block.original?.fontSize ?? block.fontSize);
  }
  return block.y + (block.fontSize * (block.lineHeight + ascent - descent)) / 2;
}

/** Greedy wrapping that follows CSS `pre-wrap` with `overflow-wrap: break-word`. */
export function wrapText(text: string, maxWidth: number, measure: (value: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r/g, "").split("\n")) {
    let line = "";
    for (const token of paragraph.match(/\s*\S+|\s+$/g) ?? []) {
      if (measure((line + token).trimEnd()) <= maxWidth) {
        line += token;
        continue;
      }
      if (line.trim()) lines.push(line.trimEnd());
      line = token.trimStart();
      // A single word wider than the box is split between letters.
      while (line.length > 1 && measure(line) > maxWidth) {
        let end = line.length - 1;
        while (end > 1 && measure(line.slice(0, end)) > maxWidth) end -= 1;
        lines.push(line.slice(0, end));
        line = line.slice(end);
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export type PlacedLine = {
  text: string;
  x: number;
  baseline: number;
  width: number;
  /** Added to each space, to fill the line as justified text does. */
  spread?: number;
  /** Last line of its paragraph. */
  ends?: boolean;
};

/** Wrap and align a changed block's text, measured with its real font. */
export function placeLines(
  block: TextBlock,
  page: PageState,
  text: string,
  measure: (value: string) => number,
  metrics: { ascent: number; descent: number },
): PlacedLine[] {
  const box = textBox(block, page);
  const first = firstBaseline(block, metrics.ascent, metrics.descent);
  const wrapped = text.split("\n").flatMap((paragraph) => {
    const lines = wrapText(paragraph, box.width, measure);
    return lines.map((value, index) => ({ value, ends: index === lines.length - 1 }));
  });
  return wrapped.map(({ value, ends }, index) => {
    const width = measure(value);
    const spare = box.width - width;
    const offset = block.align === "center" ? spare / 2 : block.align === "right" ? spare : 0;
    return { text: value, x: box.x + offset, baseline: first + index * block.fontSize * block.lineHeight, width, ends };
  });
}

/** A line as the runs to draw: one per word where its spaces are stretched. */
export function piecesOf(line: PlacedLine, measure: (value: string) => number): Array<{ text: string; x: number }> {
  if (!line.spread) return [{ text: line.text, x: line.x }];
  let x = line.x;
  return line.text.split(" ").map((word) => {
    const piece = { text: word, x };
    x += measure(word) + measure(" ") + line.spread!;
    return piece;
  });
}

// ---------------------------------------------------------------------------
// A PDF's own text, changed. Lines that don't need to move don't: untouched
// ones stay as printed, and changed ones go on the printed baselines.
// ---------------------------------------------------------------------------

export type Rect = { x: number; y: number; width: number; height: number };

export type Layout = {
  /** Lines to type. */
  lines: PlacedLine[];
  /** Printed lines left as they are. */
  kept: TextLine[];
  /** Parts of the page to paint over in the block's background first. */
  covers: Rect[];
};

/** A word of the new text, with the space before it and the line breaks typed before it. */
type Token = { text: string; space: string; breaks: number };

function tokensOf(text: string): Token[] {
  const tokens: Token[] = [];
  let breaks = 0;
  for (const [index, paragraph] of text.replace(/\r/g, "").split("\n").entries()) {
    if (index > 0) breaks += 1;
    for (const found of paragraph.match(/\s*\S+/g) ?? []) {
      const word = found.trimStart();
      tokens.push({ text: word, space: found.slice(0, found.length - word.length) || " ", breaks });
      breaks = 0;
    }
  }
  return tokens;
}

const join = (tokens: Token[]) => tokens.map((token, index) => (index ? token.space : "") + token.text).join("");

/**
 * The printed words and the line each starts on, joined the way the block's
 * text was: a word hyphenated over two lines is one word.
 */
function printedWords(lines: TextLine[]): { words: Array<{ text: string; line: number }>; split: Set<number> } {
  const words: Array<{ text: string; line: number }> = [];
  const split = new Set<number>();
  for (const [line, printed] of lines.entries()) {
    for (const [index, text] of (printed.text.match(/\S+/g) ?? []).entries()) {
      const last = words[words.length - 1];
      if (index === 0 && last && /[-‐‑]$/.test(last.text) && /^[a-zà-ÿ]/.test(text)) {
        last.text = `${last.text.slice(0, -1)}${text}`;
        split.add(line);
      } else {
        words.push({ text, line });
      }
    }
  }
  return { words, split };
}

/**
 * Where each old word's place falls among the new words, from the words the two
 * have in common. `matched` says which old words are still there.
 */
function placesIn(before: string[], after: string[]) {
  const n = before.length;
  const m = after.length;
  const common = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      common[i][j] = before[i] === after[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const places = new Array<number>(n + 1).fill(m);
  const matched = new Array<boolean>(n).fill(false);
  let i = 0;
  let j = 0;
  while (i < n) {
    if (j < m && before[i] === after[j]) {
      places[i] = j;
      matched[i] = true;
      i += 1;
      j += 1;
      continue;
    }
    // A run of changes: old words i…iEnd became new words j…jEnd.
    let iEnd = i;
    let jEnd = j;
    while (iEnd < n && !(jEnd < m && before[iEnd] === after[jEnd])) {
      if (jEnd >= m || common[iEnd + 1][jEnd] >= common[iEnd][jEnd + 1]) iEnd += 1;
      else jEnd += 1;
    }
    for (let k = i; k < iEnd; k += 1) places[k] = j + Math.min(k - i, jEnd - j);
    i = iEnd;
    j = jEnd;
  }
  return { places, matched };
}

/** Whether a block's letters take the same room as printed: only words or colour changed. */
function setAsPrinted(block: TextBlock): boolean {
  const was = block.original;
  return (
    !was ||
    (block.fontSize === was.fontSize &&
      block.fontFamily === was.fontFamily &&
      (block.fontName ?? "") === (was.fontName ?? "") &&
      (block.docFont ?? "") === (was.docFont ?? "") &&
      (block.letterSpacing ?? 0) === (was.letterSpacing ?? 0) &&
      block.bold === was.bold &&
      block.italic === was.italic &&
      block.align === was.align &&
      block.lineHeight === was.lineHeight)
  );
}

/** What to add to each space so a line of justified text reaches `width`. */
function spreadTo(text: string, natural: number, width: number, fontSize: number): number | undefined {
  const spaces = text.split(" ").length - 1;
  if (spaces === 0) return undefined;
  const spread = (width - natural) / spaces;
  return Math.max(spread, -fontSize * 0.12);
}

/** Whether a space-separated line may be stretched: not one left far too short. */
const stretchable = (natural: number, width: number) => natural > width * 0.7;

/**
 * Set a changed block of the PDF's own text. `measure` gives the width of a
 * string in points, in the block's font.
 */
export function layoutChanged(
  block: TextBlock,
  page: PageState,
  text: string,
  measure: (value: string) => number,
  metrics: { ascent: number; descent: number },
): Layout {
  const printed = block.lines;
  if (printed?.length && text.trim() && setAsPrinted(block)) {
    const layout = keepingLines(block, page, printed, text, measure);
    if (layout) return layout;
  }

  // Set afresh: cover the whole block and wrap the text in it.
  const size = block.original?.fontSize ?? block.fontSize;
  const bleed = coverBleed(block);
  const covers: Rect[] = [
    { x: block.x - bleed.x, y: block.y - bleed.top, width: block.width + bleed.x * 2, height: block.height + bleed.top + bleed.bottom },
  ];
  const lines = text.trim() ? placeLines(block, page, text, measure, metrics) : [];
  if (block.justified && block.align === "left") {
    const box = textBox(block, page);
    for (const line of lines) {
      const width = block.x + block.width - box.x;
      if (!line.ends && stretchable(line.width, width)) {
        line.spread = spreadTo(line.text, line.width, width, block.fontSize);
      }
    }
  }
  // A replacement that runs longer than its box covers what it runs over.
  const bottom = (lines[lines.length - 1]?.baseline ?? 0) + size * 0.3;
  if (bottom > block.y + block.height + size * 0.35) {
    covers.push({ x: block.x, y: block.y + block.height, width: block.width, height: bottom - block.y - block.height });
  }
  return { lines, kept: [], covers };
}

function keepingLines(
  block: TextBlock,
  page: PageState,
  printed: TextLine[],
  text: string,
  measure: (value: string) => number,
): Layout | null {
  const { words, split } = printedWords(printed);
  // Lines that don't spell out the block can't be relied on.
  if (words.map((word) => word.text).join(" ") !== block.originalText.trim().replace(/\s+/g, " ")) return null;

  const tokens = tokensOf(text);
  const was = tokensOf(block.originalText);
  const size = block.fontSize;
  const count = printed.length;

  // A bullet set apart from its words stays where it is, and so do the words' starts.
  const lead = printed[0].lead;
  const marked = lead !== undefined && words.length > 1 && tokens[0]?.text === words[0].text;
  if (marked) {
    words.shift();
    tokens.shift();
    was.shift();
    if (tokens[0]) tokens[0].breaks = 0;
  }

  const before = words.map((word) => word.text);
  const { places, matched } = placesIn(before, tokens.map((token) => token.text));
  const starts = printed.map((_, line) => {
    const first = words.findIndex((word) => word.line >= line);
    return first < 0 ? words.length : first;
  });
  starts.push(words.length);

  // The printed lines of each paragraph, and the paragraph each new word is in.
  let paragraph = 0;
  const paragraphOf = was.map((token) => (paragraph += token.breaks));
  const linesOf = new Map<number, Set<number>>();
  for (const [i, word] of words.entries()) {
    linesOf.set(paragraphOf[i], (linesOf.get(paragraphOf[i]) ?? new Set()).add(word.line));
  }
  const source = tokens.map(() => -1);
  for (let i = 0; i < words.length; i += 1) if (matched[i]) source[places[i]] = paragraphOf[i];
  for (let j = 0; j < source.length; j += 1) if (source[j] < 0) source[j] = source[j - 1] ?? paragraphOf[0];
  /** Whether the word at `from` belongs to a line that stands by itself. */
  const alone = (from: number) => (linesOf.get(source[Math.min(from, source.length - 1)])?.size ?? 1) === 1;
  /** Whether a typed or printed break before line `line` has been taken out or put in. */
  const rebroken = (line: number) => {
    const i = starts[line];
    return line > 0 && i < words.length && matched[i] && was[i].breaks > 0 !== tokens[places[i]].breaks > 0;
  };

  // Lines whose words are all still there, unbroken.
  const recoloured = Boolean(block.original && block.color !== block.original.color);
  const same = printed.map((_, line) => {
    const [a, b] = [starts[line], starts[line + 1]];
    if (recoloured || places[b] - places[a] !== b - a) return false;
    for (let i = a; i < b; i += 1) {
      if (!matched[i] || places[i] !== places[a] + i - a || (i > a && tokens[places[i]].breaks > 0)) return false;
    }
    return true;
  });
  // The halves of a hyphenated word stay or go together.
  for (const line of split) if (!same[line] || !same[line - 1]) same[line] = same[line - 1] = false;
  for (let line = 1; line < count; line += 1) if (rebroken(line)) same[line] = same[line - 1] = false;

  const overshoot = Math.max(0, ...printed.map((line) => measure(line.text) - line.width));
  const slack = size * 0.35 + overshoot;
  const right = block.x + block.width;
  const xOf = (line: number) => {
    const at = printed[Math.min(line, count - 1)];
    if (line === 0 && marked) return lead;
    // Lines past the printed ones line up with the rest, not with an indented first.
    if (line >= count && block.align === "left") {
      return count === 1 && marked ? lead : Math.min(...printed.slice(count > 1 ? 1 : 0).map((each) => each.x));
    }
    return at.x;
  };
  /** The widest a line starting with word `from` may be set. */
  const limit = (line: number, from: number) => {
    if (alone(from)) {
      const at = printed[Math.min(line, count - 1)];
      const { left, right: end } = reach(block, page, at.baseline - size * 0.6, at.baseline);
      const middle = line < count ? at.x + at.width / 2 : block.x + block.width / 2;
      const room =
        block.align === "center"
          ? 2 * Math.min(middle - left, end - middle)
          : block.align === "right"
            ? (line < count ? at.x + at.width : right) - left
            : end - xOf(line);
      return Math.max(room, block.width + slack);
    }
    if (block.align !== "left") return block.width + slack;
    return block.justified ? (right - xOf(line)) * 1.015 + overshoot : right + slack - xOf(line);
  };
  /** As `limit`, for a word not on this line before: a justified line isn't squeezed to take it. */
  const room = (line: number, from: number) =>
    block.justified && block.align === "left" && !alone(from) ? right - xOf(line) + overshoot + size * 0.05 : limit(line, from);
  const width = (from: number, to: number) => measure(join(tokens.slice(from, to)));
  /** How far a line starting at `from` can run, stopping at `to` or a typed break. */
  const fill = (from: number, to: number, line: number) => {
    let end = Math.min(to, from + 1);
    while (end < to && tokens[end].breaks === 0 && width(from, end + 1) <= limit(line, from)) end += 1;
    return end;
  };

  // A word too long for any line has to be split, which plain wrapping does.
  if (tokens.some((token, i) => measure(token.text) > Math.max(limit(0, i), limit(count, i)))) return null;

  const layout: Layout = { lines: [], kept: [], covers: [] };
  const original = block.original?.fontSize ?? size;
  const cover = (line: number, baseline: number, x0: number, x1: number) => {
    const above = line > 0 && line < count ? baseline - printed[line - 1].baseline : Infinity;
    const below = line < count - 1 ? printed[line + 1].baseline - baseline : Infinity;
    // Reach for this line's letters without touching its neighbours'.
    const up = clamp(above - original * 0.25, original * 0.76, original);
    const down = clamp(below - original * 0.76, original * 0.22, original * 0.33);
    const side = Math.max(1.5, original * 0.18);
    const left = marked && line === 0 ? x0 - 0.5 : x0 - side;
    layout.covers.push({ x: left, y: baseline - up, width: x1 + side - left, height: up + down });
  };
  const put = (line: number, baseline: number, from: number, to: number) => {
    const value = join(tokens.slice(from, to));
    const natural = measure(value);
    const at = printed[Math.min(line, count - 1)];
    let x = xOf(line);
    if (block.align === "center") x = (line < count ? at.x + at.width / 2 : block.x + block.width / 2) - natural / 2;
    if (block.align === "right") x = (line < count ? at.x + at.width : right) - natural;
    const ends = to >= tokens.length || tokens[to].breaks > 0;
    const spread =
      block.justified && block.align === "left" && !ends && stretchable(natural, right - x)
        ? spreadTo(value, natural, right - x, size)
        : undefined;
    layout.lines.push({ text: value, x, baseline, width: spread === undefined ? natural : right - x, spread });
    return { x, width: spread === undefined ? natural : right - x };
  };

  let cursor = 0;
  for (const [line, at] of printed.entries()) {
    const [a, b] = [starts[line], starts[line + 1]];
    const last = line === count - 1;
    const target = last ? tokens.length : Math.max(cursor, places[b]);
    if (same[line] && cursor === places[a] && target === places[a] + b - a) {
      layout.kept.push(at);
      cursor = target;
      continue;
    }
    const x0 = line === 0 && marked ? lead : at.x;
    // The printed words go; a longer line runs on over whatever space is free.
    cover(line, at.baseline, x0, at.x + at.width);
    if (cursor >= tokens.length) continue;
    let end = cursor < target ? fill(cursor, target, line) : cursor;
    // A line left much shorter than printed, or joined to the next, takes words up from it.
    // A justified one takes all that fit, so its spaces aren't stretched to make up the difference.
    if (!last && end === target) {
      const full = block.justified || rebroken(line + 1);
      while (
        end < tokens.length &&
        (end === cursor || tokens[end].breaks === 0) &&
        (full || width(cursor, end) < at.width - (right - block.x) * 0.25) &&
        width(cursor, end + 1) <= room(line, cursor)
      ) {
        end += 1;
      }
    }
    if (end === cursor) continue;
    put(line, at.baseline, cursor, end);
    cursor = end;
  }

  // What no longer fits goes on new lines below, spaced as the block is.
  const pitch = count > 1 ? (printed[count - 1].baseline - printed[0].baseline) / (count - 1) : size * block.lineHeight;
  let baseline = printed[count - 1].baseline;
  for (let line = count; cursor < tokens.length; line += 1) {
    const end = fill(cursor, tokens.length, line);
    baseline += pitch * Math.max(1, tokens[cursor].breaks);
    const set = put(line, baseline, cursor, end);
    cover(line, baseline, set.x, set.x + set.width);
    cursor = end;
  }
  return layout;
}

// ---------------------------------------------------------------------------
// One printed line made of several runs, like a label, a bold amount and the
// words after it. Each run is a block; changing one moves those that follow.
// ---------------------------------------------------------------------------

/** What measuring and placing a block's text takes. */
export type Setting = {
  text: string;
  measure: (value: string) => number;
  metrics: { ascent: number; descent: number };
};

/** The run that carries on where `block` stops. */
function runAfter(block: TextBlock, runs: TextBlock[]): TextBlock | undefined {
  const line = block.lines![0];
  const size = block.fontSize;
  return runs.find((other) => {
    const next = other.lines![0];
    const gap = next.x - line.x - line.width;
    // Dot leaders give way rather than move along.
    return other !== block && Math.abs(next.baseline - line.baseline) < size * 0.2 && gap > -size * 0.3 && gap < size * 0.8 && !/^[\s.·…_]+$/.test(other.originalText);
  });
}

/** The printed lines of more than one run in which something has changed. */
function changedRows(page: PageState): TextBlock[][] {
  const runs = page.blocks.filter((block) => !block.isNew && !block.ocr && block.lines?.length === 1);
  const after = new Map(runs.map((run) => [run, runAfter(run, runs)]));
  const followers = new Set(after.values());
  return runs
    .filter((run) => !followers.has(run) && after.get(run))
    .map((head) => {
      const row = [head];
      for (let next = after.get(head); next && !row.includes(next); next = after.get(next)) row.push(next);
      return row;
    })
    .filter((row) => row.some((block) => block.edited));
}

/** The PDF's own blocks that have to be set again: the changed ones, and any sharing a line with them. */
export function retypedBlocks(page: PageState): TextBlock[] {
  const blocks = new Set(page.blocks.filter((block) => block.edited && !block.isNew && !block.ocr));
  for (const row of changedRows(page)) for (const block of row) blocks.add(block);
  return page.blocks.filter((block) => blocks.has(block));
}

/** Set a row of runs as the one line it was, wrapping only at the margin. */
function flowRow(page: PageState, row: TextBlock[], settingOf: (block: TextBlock) => Setting): Array<[string, Layout]> {
  const head = row[0].lines![0];
  const tail = row[row.length - 1].lines![0];
  const end = tail.x + tail.width;
  const size = row[0].fontSize;
  const margin = marginOf(page);
  let right = Math.max(page.width - margin, end);
  for (const other of page.blocks) {
    if (row.includes(other) || !other.text.trim() || other.x < end - 1) continue;
    if (other.y + other.height > head.baseline - size * 0.6 && other.y < head.baseline) right = Math.min(right, other.x - size * 0.5);
  }

  let pen = head.x;
  let baseline = head.baseline;
  const set = row.map((block, index) => {
    const { text, measure } = settingOf(block);
    const printed = block.lines![0];
    const before = row[index - 1]?.lines![0];
    // The printed space before this run, unless everything ahead of it was deleted.
    let x = before && (pen > head.x || baseline > head.baseline) ? pen + printed.x - before.x - before.width : pen;
    const lines: PlacedLine[] = [];
    let current = "";
    const place = () => {
      if (!current) return;
      lines.push({ text: current, x, baseline, width: measure(current) });
      pen = x + measure(current);
    };
    for (const word of tokensOf(text)) {
      const longer = current ? current + word.space + word.text : word.text;
      if ((word.breaks > 0 || x + measure(longer) > right + size * 0.35) && (current || x > head.x + 0.5)) {
        place();
        baseline += block.fontSize * block.lineHeight;
        x = head.x;
        current = word.text;
      } else {
        current = longer;
      }
    }
    place();
    return lines;
  });

  // A right-aligned or centred line keeps that edge or middle.
  const inset = head.x > margin + size;
  if (baseline === head.baseline && inset) {
    const shift = row[row.length - 1].align === "right" ? end - pen : Math.abs((head.x + end) / 2 - page.width / 2) < 2 ? (end - pen) / 2 : 0;
    for (const lines of set) for (const line of lines) line.x += shift;
  }

  return row.map((block, index): [string, Layout] => {
    const printed = block.lines![0];
    const lines = set[index];
    const stayed = !block.edited && lines.length === 1 && Math.abs(lines[0].x - printed.x) < 0.5 && lines[0].baseline === printed.baseline;
    if (stayed) return [block.id, { lines: [], kept: [printed], covers: [] }];

    const original = block.original?.fontSize ?? block.fontSize;
    const side = Math.max(1.5, original * 0.18);
    const around = (x0: number, x1: number, at: number): Rect => ({ x: x0, y: at - original * 0.9, width: x1 - x0, height: original * 1.2 });
    // The padding stops short of the neighbouring runs, which may be staying.
    const before = row[index - 1]?.lines![0];
    const after = row[index + 1]?.lines![0];
    const covers = [
      around(
        Math.max(printed.x - side, before ? before.x + before.width + 0.3 : -Infinity),
        Math.min(printed.x + printed.width + side, after ? after.x - 0.3 : Infinity),
        printed.baseline,
      ),
      // Words that moved down a line cover what they now run over.
      ...lines.filter((line) => line.baseline !== printed.baseline).map((line) => around(line.x, line.x + line.width, line.baseline)),
    ];
    return [block.id, { lines, kept: [], covers }];
  });
}

/** Where everything `retypedBlocks` names goes. */
export function layoutRetyped(page: PageState, settingOf: (block: TextBlock) => Setting): Map<string, Layout> {
  const layouts = new Map(changedRows(page).flatMap((row) => flowRow(page, row, settingOf)));
  for (const block of retypedBlocks(page)) {
    if (layouts.has(block.id)) continue;
    const { text, measure, metrics } = settingOf(block);
    layouts.set(block.id, layoutChanged(block, page, text, measure, metrics));
  }
  return layouts;
}
