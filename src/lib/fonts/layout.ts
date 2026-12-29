/**
 * Line breaking and placement shared by the editor and the exports, so what is
 * on screen is what comes out.
 */
import { clamp, coverBleed } from "@/lib/format";
import { growthOf, shiftAt, type Growth, type Shift } from "@/lib/image/reflow";
import type { PageState, TextBlock, TextLine, TextRule } from "@/lib/types";

const NO_SHIFTS: Shift[] = [];

const printedSize = (block: TextBlock) => block.original?.fontSize ?? block.fontSize;

/** The room a block's changed text may take: no wider than the space left before whatever stands beside it on its lines. */
function heldToColumn(block: TextBlock, page: PageState): TextBlock {
  if (block.isNew || block.ocr || block.align !== "left" || block.column !== undefined || !block.lines?.length) return block;
  const size = printedSize(block);
  const top = Math.min(...block.lines.map((line) => line.baseline)) - size;
  const bottom = Math.max(...block.lines.map((line) => line.baseline)) + size * 0.3;
  const left = Math.min(...block.lines.map((line) => line.x));
  const end = Math.max(...block.lines.map((line) => line.x + line.width));
  let edge = Infinity;
  for (const other of page.blocks) {
    if (other === block || other.isNew || !other.text.trim()) continue;
    if (other.y + other.height <= top || other.y >= bottom) continue;
    if (other.x >= end - size * 0.5) edge = Math.min(edge, other.x - size * 0.6);
  }
  return edge < Infinity && edge > left + size * 4 ? { ...block, column: edge } : block;
}

/**
 * Whether each printed line of a block stands by itself, as a heading or the
 * rows of an address do, rather than wrapping as a paragraph.
 */
function standsAlone(block: TextBlock): boolean {
  if (!block.lines?.length) return block.height < block.fontSize * 1.8 && !block.text.includes("\n");
  return block.originalText.split("\n").length >= block.lines.length;
}

/**
 * A block read from a picture whose lines were padded out with paper past a
 * word's width, or run off the picture's edges: set to the words, inside the
 * picture, as it would be read now. A line's first edge is the reader's own.
 */
export function heldToWords(block: TextBlock, page: PageState): TextBlock {
  const lines = block.lines;
  if (!block.ocr || block.isNew || !lines?.length || block.align === "left") return block;
  const size = block.original?.fontSize ?? block.fontSize;
  const edge = Math.min(size, page.width * 0.06);
  let moved = false;
  const kept = lines.map((line) => {
    if (!line.words?.length) return line;
    const left = Math.min(...line.words.map((word) => word.x));
    const right = Math.max(...line.words.map((word) => word.x + word.width));
    if (right <= left) return line;
    const width = right - left;
    if (width > page.width - edge * 2) return line;
    const x = clamp(line.x, edge, page.width - edge - width);
    const end = x + width;
    if (Math.abs(x - line.x) < 0.75 && Math.abs(end - (line.x + line.width)) < 0.75) return line;
    moved = true;
    return { ...line, x, width };
  });
  if (!moved) return block;
  const left = Math.min(...kept.map((line) => line.x));
  const right = Math.max(...kept.map((line) => line.x + line.width));
  const shift = left - lines[0].x;
  return { ...block, x: block.x + shift, width: Math.max(4, right - left), lines: kept };
}

/** The middle of a block read from a picture's printed words, where its box was padded out away from them. */
export function wordsMiddle(block: TextBlock): number | undefined {
  if (!block.ocr || block.isNew || block.align !== "center") return undefined;
  const words = block.lines?.flatMap((line) => line.words ?? []) ?? [];
  if (!words.length) return undefined;
  const middle = (Math.min(...words.map((word) => word.x)) + Math.max(...words.map((word) => word.x + word.width))) / 2;
  return Math.abs(middle - (block.x + block.width / 2)) > 1 ? middle : undefined;
}

/** A block read from a picture that was stored with a line wider than its words: set to the words. */
export function trimmedToWords(block: TextBlock): TextBlock {
  const words = block.lines?.flatMap((line) => line.words ?? []) ?? [];
  if (!block.ocr || block.isNew || block.original?.width !== undefined || words.length === 0 || block.align === "left") return block;
  const left = Math.min(...words.map((word) => word.x));
  const right = Math.max(...words.map((word) => word.x + word.width));
  const size = block.original?.fontSize ?? block.fontSize;
  if (block.width - (right - left) < size * 0.6) return block;
  return { ...block, x: left, width: right - left };
}

/**
 * A block read from a picture that was given another font or size: printed on
 * the middle of its line, as a name or heading is, so it stays there. Shorter,
 * it moves back into the middle; taller, it grows evenly up and down.
 */
export function reseatedBlock(block: TextBlock): TextBlock {
  const printed = block.original;
  if (!block.ocr || block.isNew || !block.edited || !printed) return block;
  if (block.fontFamily === printed.fontFamily && (block.fontName ?? "") === (printed.fontName ?? "") && !block.bold === !printed.bold && !block.italic === !printed.italic) {
    return block;
  }
  const lines = block.lines;
  if (!lines?.length || lines.some((line) => line.baseline < lines[0].baseline - 0.01)) return block;
  const slope = Math.tan(((block.angle ?? 0) * Math.PI) / 180);
  const left = Math.min(...lines.map((line) => line.x));
  const right = Math.max(...lines.map((line) => line.x + line.width));
  const middle = (left + right) / 2;
  const drift = block.align === "left" ? 0 : block.align === "center" ? block.x + block.width / 2 - middle : block.x + block.width - right;
  const size = block.fontSize;
  // The size a picture's words were shown in, set smaller to stay in their place, is not a size chosen for them.
  const shown = block.ocr && !block.isNew ? size : (block.displaySize ?? size);
  const rise = (lines[0].baseline + slope * (middle - lines[0].x) - (block.y + block.height / 2) - (0.9 - 0.23) / 2 * size) / 1.13;
  const up = (rise * (shown - size)) / size;
  const dx = Math.abs(drift) < 0.5 ? 0 : drift;
  let dy = up - slope * dx;
  if (Math.abs(dy) < 0.01) dy = 0;
  if (!dx && !dy) return block;
  return {
    ...block,
    x: block.x + dx,
    y: block.y + dy,
    lines: lines.map((line) => ({ ...line, x: line.x + dx, baseline: line.baseline + dy })),
  };
}

/** The words printed, left edge to right edge, where the reader padded the line out with paper. */
export function seatedBounds(block: TextBlock): TextBlock {
  const printed = block.original;
  if (!block.ocr || block.isNew || printed?.width === undefined || block.align === "left" || wordsMiddle(block) === undefined) return block;
  const size = printed.fontSize;
  const lines = (block.lines ?? []).map((line) => {
    if (!line.words?.length) return line;
    const left = Math.min(...line.words.map((word) => word.x));
    const right = Math.max(...line.words.map((word) => word.x + word.width));
    // As far as they stand inside the line, and no further than it does.
    const inset = clamp(line.x - left, 0, size * 0.3);
    const pad = clamp(right - line.x - line.width, 0, size * 0.3);
    return inset < 0.75 && pad < 0.75 ? line : { ...line, x: left, width: right - left };
  });
  const left = Math.min(...lines.map((line) => line.x));
  const right = Math.max(...lines.map((line) => line.x + line.width));
  const by = right - left - printed.width;
  if (by < size * 0.5 || lines.every((line, index) => line === block.lines![index])) return block;
  return {
    ...block,
    x: block.x + (left - block.lines![0].x),
    width: block.width - by,
    lines,
  };
}

/** The page's side margin, read off where its text starts and ends. */
function marginOf(page: PageState): number {
  const printed = page.blocks.filter((block) => !block.isNew && block.originalText.trim());
  const nearest = Math.min(...printed.map((block) => Math.min(block.x, page.width - block.x - block.width)));
  return clamp(nearest, 0, page.width * 0.12);
}

/** Whether each printed line was ended on purpose, going by the breaks in its text. */
function forcedBreaks(block: TextBlock): boolean[] {
  let cursor = 0;
  return (block.lines ?? []).map((line) => {
    for (const word of line.text.trim().split(/\s+/)) {
      const at = block.originalText.indexOf(word, cursor);
      if (at >= 0) cursor = at + word.length;
    }
    return /^[^\S\n]*\n/.test(block.originalText.slice(cursor));
  });
}

/**
 * What a paragraph's own lines don't say but the rest of the page can: where
 * its column ends, and whether that column is set justified. A column ends
 * where justified paragraphs do, where right-aligned lines do, or where the
 * margin mirrors the paragraph's own, as far as the printed breaks allow it.
 */
export function settleColumns(page: PageState): void {
  const printed = page.blocks.filter((block) => !block.isNew && block.lines?.length);
  // Columns of a crooked picture are straight along its tilt, not along the page.
  const tilt = ((printed.reduce((sum, block) => sum + (block.angle ?? 0), 0) / Math.max(1, printed.length)) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const along = (x: number, baseline: number) => x * cos + baseline * sin;
  const leftOf = (block: TextBlock) => Math.min(...block.lines!.map((line) => along(line.x, line.baseline)));
  const endOfLine = (line: TextLine) => along(line.x + line.width, line.baseline + Math.tan(tilt) * line.width);
  const rightOf = (block: TextBlock) => Math.max(...block.lines!.map(endOfLine));
  /** Where along a block's first line an edge found that way falls. */
  const across = (block: TextBlock, edge: number) => {
    const [line] = block.lines!;
    return (edge - (line.baseline - Math.tan(tilt) * line.x) * sin) * cos;
  };
  const sharesLeft = (a: TextBlock, b: TextBlock) => Math.abs(leftOf(a) - leftOf(b)) < a.fontSize * 0.6;
  const alike = (a: TextBlock, b: TextBlock) =>
    a.fontFamily === b.fontFamily && a.bold === b.bold && a.italic === b.italic && Math.abs(a.fontSize / b.fontSize - 1) < 0.05;
  const justified = printed.filter((block) => block.justified && block.lines!.length > 1);
  const ragged = printed.filter((block) => block.align === "right").map(rightOf);
  const margin = marginOf(page);

  for (const block of printed) {
    if (block.align !== "left" || (block.justified && block.lines!.length > 1)) continue;
    const lines = block.lines!;
    const size = block.fontSize;
    const near = size * 0.2 + 1;
    const forced = forcedBreaks(block);
    const wrapped = lines.slice(0, -1).flatMap((line, i) => (forced[i] ? [] : [i]));

    // Too short to show it, but set like the justified paragraphs around it.
    const column = justified.find((other) => other !== block && alike(block, other) && sharesLeft(block, other));
    if (column) {
      const edge = rightOf(column);
      const prose = lines.length === 1 && block.text.trim().split(/\s+/).length >= 8 && /[.!?]["'”’)]?$/.test(block.text.trim());
      const flush = wrapped.length > 0 && wrapped.every((i) => Math.abs(endOfLine(lines[i]) - edge) <= near);
      if (rightOf(block) <= edge + near && (prose || flush)) {
        block.justified = true;
        block.column = across(block, edge);
        continue;
      }
    }

    if (wrapped.length === 0) continue;
    // Each break says the next word didn't fit, so the column ends short of where it would have.
    const least = rightOf(block);
    const most = Math.min(
      ...wrapped.map((i) => {
        const next = lines[i + 1];
        const word = next.text.trim().split(/\s+/)[0];
        const width = next.words?.[0]?.width ?? (next.width * word.length) / Math.max(1, next.text.length);
        return endOfLine(lines[i]) + size * 0.25 + width;
      }),
    );
    // A page's margins only tell anything when its text runs level with them.
    const level = Math.abs(tilt) < 0.005;
    const edge = [
      justified.filter((other) => sharesLeft(block, other)).map(rightOf),
      ragged,
      level ? [page.width - leftOf(block)] : [],
      level ? [page.width - margin] : [],
    ]
      .map((edges) => edges.filter((each) => each >= least - 0.5 && each < most))
      .find((edges) => edges.length > 0);
    if (edge) {
      const widest = Math.max(...edge);
      if (widest > least + 1) block.column = across(block, widest);
    }
  }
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
export function textBox(printed: TextBlock, page: PageState): { x: number; width: number } {
  const block = trimmedToWords(printed);
  const box = openBox(block, page);
  // A picture's words keep a word's width clear of the page's edges.
  if (block.ocr && !block.isNew) {
    const edge = Math.min(marginOf(page), block.fontSize);
    const left = Math.max(box.x, edge);
    const right = Math.min(box.x + box.width, page.width - edge);
    if (right > left + block.width) {
      const room =
        block.align === "center"
          ? centred(block, box, left, right)
          : block.align === "right"
            ? { x: left, width: Math.max(0, box.x + box.width - left) }
            : { x: left, width: Math.max(0, right - left) };
      return limitedBox(block, room);
    }
  }
  return limitedBox(block, box);
}

function centred(block: TextBlock, box: { x: number; width: number }, left: number, right: number) {
  const middle = block.x + block.width / 2;
  const half = Math.max(box.width / 2, Math.min(middle - left, right - middle));
  return { x: middle - half, width: half * 2 };
}

function limitedBox(block: TextBlock, box: { x: number; width: number }): { x: number; width: number } {
  if (!block.limit || block.isNew) return box;
  // Never narrower than what was printed there.
  let left = Math.max(box.x, Math.min(block.x, block.limit.left));
  let right = Math.min(box.x + box.width, Math.max(block.x + block.width, block.limit.right));
  if (block.align === "center") {
    const middle = wordsMiddle(block) ?? block.x + block.width / 2;
    const half = Math.min(middle - left, right - middle);
    [left, right] = [middle - half, middle + half];
  }
  return { x: left, width: right - left };
}

function openBox(block: TextBlock, page: PageState): { x: number; width: number } {
  if (block.isNew) return { x: block.x, width: block.width };
  const slack = block.fontSize * 0.35;
  const x = block.align === "center" ? block.x - slack / 2 : block.align === "right" ? block.x - slack : block.x;
  const width = block.width + slack;
  if (block.column !== undefined && block.align === "left") {
    return { x, width: block.justified ? block.column - x : Math.max(width, block.column - x) };
  }
  if (!standsAlone(block)) return { x, width };

  const { left, right } = reach(block, page, block.y + block.height * 0.3, block.y + block.height * 0.7);
  if (block.align === "center") {
    const middle = wordsMiddle(block) ?? block.x + block.width / 2;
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
    return block.lines?.[0]?.baseline ?? block.printed?.[0]?.baseline ?? block.y + (block.original?.fontSize ?? block.fontSize);
  }
  return block.y + (block.fontSize * (block.lineHeight + ascent - descent)) / 2;
}

/** Greedy wrapping that follows CSS `pre-wrap` with `overflow-wrap: break-word`. */
/** `capped`: words wider than `maxWidth` are split between their letters, to stay inside it. */
export function wrapText(text: string, maxWidth: number, measure: (value: string) => number, capped = true): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r/g, "").split("\n")) {
    let line = "";
    for (const token of paragraph.match(/\s*\S+|\s+$/g) ?? []) {
      if (measure((line + token).trimEnd()) <= maxWidth || (!line.trim() && !capped)) {
        line += token;
        continue;
      }
      if (line.trim()) lines.push(line.trimEnd());
      line = token.trimStart();
      if (!capped) continue;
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

/** A line as it is set: printed words are only moved where the page has moved. */
/** A line as it is set: printed words are only moved where the page has moved. */
export type SetLine = { text: string; x: number; baseline: number; width: number; size?: number };

export type PlacedLine = {
  text: string;
  x: number;
  baseline: number;
  width: number;
  /** Added to each space, to fill the line as justified text does. */
  spread?: number;
  /** Last line of its paragraph. */
  ends?: boolean;
  /** Which word of the block's text it starts with. */
  word?: number;
  /** A colour, weight, slant, underlines or highlights of its own. */
  mark?: Mark;
  /** How many of the block's words come before it. */
  offset?: number;
  /** The size its words are set at, where that is not the block's own. */
  size?: number;
};

/** How printed words were dressed, apart from their font. */
/** How a word is set differently from the rest of its block. */
export type Look = { bold?: boolean; italic?: boolean; color?: string; rules: Array<Omit<TextRule, "from" | "to">> };

export type Mark = Look;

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
  let word = 0;
  return wrapped.map(({ value, ends }, index) => {
    const width = measure(value);
    const spare = box.width - width;
    const offset = block.align === "center" ? spare / 2 : block.align === "right" ? spare : 0;
    const from = word;
    word += value.match(/\S+/g)?.length ?? 0;
    return { text: value, x: box.x + offset, baseline: first + index * block.fontSize * block.lineHeight, width, ends, word: from };
  });
}

/** A line's highlights (`under` the letters) or underlines and strikes (`over` them), as boxes. */
export function barsOf(line: SetLine, size: number, layer: "under" | "over") {
  const rules = "mark" in line ? (line as PlacedLine).mark?.rules ?? [] : [];
  return rules
    .filter((rule) => (rule.bottom - rule.top > 0.4) === (layer === "under"))
    .map((rule) => ({
      x: line.x,
      y: line.baseline + rule.top * size,
      width: line.width,
      height: (rule.bottom - rule.top) * size,
      color: rule.color,
    }));
}

/** A line as the runs to draw: one per word where its spaces are stretched. */
export function piecesOf(line: SetLine, measure: (value: string) => number): Array<{ text: string; x: number }> {
  const spread = "spread" in line ? (line as PlacedLine).spread : undefined;
  if (!spread) return [{ text: line.text, x: line.x }];
  let x = line.x;
  return line.text.split(" ").map((word) => {
    const piece = { text: word, x };
    x += measure(word) + measure(" ") + spread;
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
  covers: Array<Rect & { block?: string }>;
  /**
   * The lines are set past their column's end, down the page, through what
   * was printed under it. Those words are painted out and set again lower.
   */
  wide?: boolean;
  /** The block's words were printed here, on a page of the PDF's own text, before it moved them down. */
  moved?: TextLine[];
  /** Where the page moved to make room for these lines. */
  wideAt?: Shift[];
  /** A picture's words whose new lines run down into the block below it: the room the block below took before it moved. */
  took?: Rect[];
  /** The words below were taken in as they were printed: from this line of the block on, each printed line keeps its own place. */
  joined?: number;
  /** A picture's printed lines that new words were set over: painted out where they are printed. */
  over?: Rect[];
  /** A picture's words set as they were printed, where the page has moved: the first line was printed this far down. */
  asPrinted?: number;
  /** The lines as they are set, where they are set otherwise than `lines` has them: printed words, only moved where the page has. */
  set?: SetLine[];
  /**
   * Set for a picture's block whose words are set where they were printed: how
   * many of its printed lines, from the first, stand as they were printed.
   */
  stand?: number;
  /** A picture's block whose new words could not be set on its printed lines: they are set afresh over all of them. */
  reset?: boolean;
  /** The size its words are set in, where the lines they are set in say otherwise than the block does. */
  size?: number;
};

/** A word of the new text, with the space before it and the line breaks typed before it. */
type Token = { text: string; space: string; breaks: number; spaces: number };

function tokensOf(text: string): Token[] {
  const tokens: Token[] = [];
  let breaks = 0;
  for (const [index, paragraph] of text.replace(/\r/g, "").split("\n").entries()) {
    if (index > 0) breaks += 1;
    for (const found of paragraph.match(/\s*\S+/g) ?? []) {
      const word = found.trimStart();
      tokens.push({ text: word, space: found.slice(0, found.length - word.length) || " ", breaks, spaces: found.length - word.length });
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
function printedWords(lines: TextLine[]): { words: Array<{ text: string; line: number; at: number; gap?: number }>; split: Set<number> } {
  const words: Array<{ text: string; line: number; at: number; gap?: number }> = [];
  const split = new Set<number>();
  for (const [line, printed] of lines.entries()) {
    // The space before each word of a line read from a picture.
    const seen = printed.words;
    const gaps =
      seen?.length === (printed.text.match(/\S+/g)?.length ?? -1)
        ? seen.map((word, index) => (index > 0 ? word.x - seen[index - 1].x - seen[index - 1].width : undefined))
        : [];
    for (const [index, text] of (printed.text.match(/\S+/g) ?? []).entries()) {
      const last = words[words.length - 1];
      if (index === 0 && last && /[-‐‑]$/.test(last.text) && /^[a-zà-ÿ]/.test(text)) {
        last.text = `${last.text.slice(0, -1)}${text}`;
        split.add(line);
      } else {
        words.push({ text, line, at: index, gap: gaps[index] });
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

/** The colour, underlines and highlights of one printed word. */
function markOf(line: TextLine, index: number, measure: (value: string) => number, block: TextBlock): Mark | undefined {
  const found = [...line.text.matchAll(/\S+/g)][index];
  if (!found) return undefined;
  // Where its middle is: known for a picture, otherwise found by measuring and fitted to the line.
  const read = line.words?.[index];
  const x =
    read?.text === found[0]
      ? read.x + read.width / 2
      : line.x + (line.width * (measure(line.text.slice(0, found.index)) + measure(found[0]) / 2)) / (measure(line.text) || 1);
  const rules = (line.rules ?? []).flatMap(({ from, to, ...rule }) => (x > from && x < to ? [rule] : []));
  const color = line.tints?.find((tint) => tint.word === index)?.color;
  // A word set bold or italic in a line that isn't, as a link in italics is.
  const style = line.words?.[index]?.style;
  const bold = style?.bold !== undefined && style.bold !== block.bold ? style.bold : undefined;
  const italic = style?.italic !== undefined && style.italic !== block.italic ? style.italic : undefined;
  return color || rules.length || bold !== undefined || italic !== undefined ? { bold, italic, color, rules } : undefined;
}

/**
 * How each word of a block's new text is dressed, going by the printed words it
 * replaces or has been put among.
 */
export function marksFor(block: TextBlock, text: string, measure: (value: string) => number): Array<Mark | undefined> | undefined {
  const lines = block.lines;
  if (!lines?.some((line) => line.rules || line.tints)) return undefined;
  const printed = printedWords(lines).words;
  const marks = printed.map(({ line, at }) => markOf(lines[line], at, measure, block));
  // A colour picked for the block replaces the printed ones, underlines included.
  if (block.original && block.color !== block.original.color) {
    for (const mark of marks) {
      if (!mark) continue;
      mark.color = undefined;
      mark.rules = mark.rules.map((rule) => (rule.bottom - rule.top > 0.4 ? rule : { ...rule, color: block.color }));
    }
  }

  const words = tokensOf(text).map((token) => token.text);
  const key = (mark?: Mark) => JSON.stringify(mark ?? null);
  if (marks.every((mark) => key(mark) === key(marks[0]))) return words.map(() => marks[0]);
  const { places, matched } = placesIn(
    printed.map((word) => word.text),
    words,
  );
  const result = new Array<Mark | undefined>(words.length);
  // Walk from one word that stayed to the next, dressing what lies between.
  let old = -1;
  let now = -1;
  for (let i = 0; i <= marks.length; i += 1) {
    if (i < marks.length && !matched[i]) continue;
    const next = i < marks.length ? places[i] : words.length;
    const gone = i - old - 1;
    for (let j = now + 1; j < next; j += 1) {
      // New words take after those they replace; ones put in, after both sides.
      if (gone > 0) result[j] = marks[old + 1 + Math.min(j - now - 1, gone - 1)];
      else if (key(marks[old]) === key(marks[i])) result[j] = marks[i];
    }
    if (i < marks.length) result[next] = marks[i];
    old = i;
    now = next;
  }
  return result;
}

/** Whether a space-separated line may be stretched: not one left far too short. */
const stretchable = (natural: number, width: number) => natural > width * 0.7;

/** A line set in pieces, one for each run of words that look alike. */
function dressed(
  lines: PlacedLine[],
  marks: Array<Mark | undefined>,
  measure: (value: string) => number,
  styled: (value: string, look: Look) => number,
  block: TextBlock,
): PlacedLine[] {
  return lines.flatMap((line) => {
    const words = [...line.text.matchAll(/\S+/g)];
    const runs: Array<{ from: number; to: number; key: string; mark?: Mark }> = [];
    for (const index of words.keys()) {
      const mark = marks[(line.offset ?? 0) + (line.word ?? 0) + index];
      const key = JSON.stringify(mark ?? null);
      const last = runs[runs.length - 1];
      if (last?.key === key) last.to = index + 1;
      else runs.push({ from: index, to: index + 1, key, mark });
    }
    if (runs.length < 2) return [{ ...line, mark: runs[0]?.mark }];
    const plain = (value: string) => measure(value) + (line.spread ?? 0) * Math.max(0, value.split(" ").length - 1);
    /** A run's width, in its own weight and slant. */
    const own = (value: string, mark?: Mark) =>
      mark && (mark.bold !== undefined || mark.italic !== undefined) ? styled(value, mark) : plain(value);
    // The printed words the block's text stands in for, in order.
    const printed = printedWords(block.lines ?? []).words;
    const first = (line.offset ?? 0) + (line.word ?? 0);
    let x = line.x;
    return runs.map(({ from, to, mark }, index) => {
      const start = words[from].index;
      const text = line.text.slice(start, words[to - 1].index + words[to - 1][0].length);
      if (index > 0) {
        // A word set apart keeps the space it had from the word before it, or a plain one.
        const gap = printed[first + from]?.gap;
        x += gap !== undefined && line.spread === undefined ? gap : plain(" ");
      }
      const set: PlacedLine = { ...line, text, x, width: own(text, mark), mark, offset: first + from };
      x += set.width;
      return set;
    });
  });
}

/** What to add to each space so a line of justified text reaches `width`. */
function spreadTo(text: string, natural: number, width: number, fontSize: number): number | undefined {
  const spaces = text.split(" ").length - 1;
  if (spaces === 0) return undefined;
  const spread = (width - natural) / spaces;
  return Math.max(spread, -fontSize * 0.12);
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

/** Stretch the lines of a justified block to its right edge, all but the last of each paragraph. */
export function justify<L extends { text: string; x: number; baseline: number; width: number; ends?: boolean; spread?: number }>(block: TextBlock, page: PageState, lines: L[]): L[] {
  if (!block.justified || block.align !== "left") return lines;
  const width = (block.column ?? block.x + block.width) - textBox(block, page).x;
  for (const line of lines) {
    if (!line.ends && stretchable(line.width, width)) {
      line.spread = spreadTo(line.text, line.width, width, block.fontSize);
    }
  }
  return lines;
}

/**
 * Set a changed block of the PDF's own text. `measure` gives the width of a
 * string in points, in the block's font.
 */
export function baselineSet(printed: TextBlock, metrics: { ascent: number; descent: number }): number {
  return firstBaseline(printed, metrics.ascent, metrics.descent);
}

export function layoutChanged(
  printed: TextBlock,
  page: PageState,
  text: string,
  measure: (value: string) => number,
  metrics: { ascent: number; descent: number },
  styled?: Setting["styled"],
  wide = false,
  /** The block its printed lines are kept as they stand in, where that is not `printed` itself: a picture's. */
  keptAs: TextBlock = printed,
): Layout {
  // Shrunk to stay in its place, it is set smaller than its size says.
  // Words read from a picture that could not stand on their printed lines are set afresh in their place, in the size
  // chosen for the block, whatever size they were shown in: each line of them as small as keeps it to its room.
  const afresh = printed.reset === true && printed.ocr && !printed.isNew;
  const block = afresh
    ? { ...printed, displaySize: undefined, fittedSize: undefined }
    : // Set smaller to stay in its place, a block is still printed in the size it was printed in.
      printed.fittedSize === undefined
      ? printed
      : { ...printed, fontSize: printed.fittedSize, original: printed.original && { ...printed.original, fontSize: printed.fittedSize } };
  // `wide`: words that didn't fit beside their neighbour may take the room below it, as a printed page sets on past a column's end.
  const room = wide || afresh ? block : heldToColumn(block, page);
  const before = printed.lines;
  if (!afresh && before?.length && text.trim() && setAsPrinted(room)) {
    const layout = keepingLines(room, page, before, text, measure);
    if (layout) return wide ? { ...layout, wide: true } : layout;
    // Words of a picture set where they were printed keep the lines that still stand, and set the rest over the others.
    // Words that can stand nowhere on their lines are set afresh in their place instead: what was printed there always goes.
    if (room.ocr) {
      const asKept = printedOver(before, keptAs.lines?.length ? keptAs.lines : before);
      // `true` when the new words can stand on their printed lines, or the lines still read as they did. Anything else,
      // including a block that could not be read as printed, is set afresh: what was printed there always goes.
      const keep = keepAsPrinted(room, page, before, text, measure);
      if (keep === true) return asKept;
      // Set afresh in their place instead, in the size chosen for the block: what was printed there always goes.
      return layoutChanged({ ...block, reset: true, fittedSize: undefined }, page, text, measure, metrics, styled, wide, keptAs);
    }
  }

  // Set afresh: cover the whole block and wrap the text in it. Words that can only be set inside the block's own lines go in first.
  const size = block.original?.fontSize ?? block.fontSize;
  const own = block.fontSize;
  // Set where it was printed, a centred or right-set line keeps its middle or right edge, and is kept to the room beside.
  const sits = !block.isNew && block.lines?.length ? block.lines : undefined;
  const fitted = { ...block, fontSize: own, column: room.column };
  // A picture's words set afresh are set in the room printed words have, and stay inside it: a longer centred name
  // is set smaller, about the middle of what was printed, rather than running on past the page's edge. A word is
  // never set wider than the page, however it is aligned.
  const keep = afresh || (block.ocr && !block.isNew && sits) ? textBox(block, page) : undefined;
  const edge = keep ? Math.min(keep.x, page.width - keep.x - keep.width, own) : 0;
  const within = (line: PlacedLine, x: number, measuring: (text: string) => number): PlacedLine => {
    if (!keep) return { ...line, x };
    const left = Math.max(0, edge);
    const right = Math.min(page.width, page.width - edge);
    let width = line.width;
    let size = line.size;
    if (width > right - left + 0.5) {
      size = own * Math.max(0.04, ((right - left) * 0.99) / width);
      width = measuring(line.text) * (size / own);
    }
    if (size === undefined) return { ...line, x: clamp(x, left, Math.max(left, right - width)) };
    return { ...line, x: clamp(x, left, Math.max(left, right - width)), width, size };
  };
  const setLines = (value: string, measuring: (text: string) => number, measures: { ascent: number; descent: number }) => {
    const placed = placeLines(fitted, page, value, measuring, measures);
    // The box printed words stand in: a picture's own box is padded out from them, about another middle.
    const box = wordsBox(block);
    // New lines keep the middle of a centred block's printed words, or the right edge of a right-set one. A picture's
    // printed words are where they were inked, not the padded box round them.
    const sitsMiddle = sits ? (Math.min(...sits.map((line) => line.x)) + Math.max(...sits.map((line) => line.x + line.width))) / 2 : undefined;
    const sitsRight = sits ? Math.max(...sits.map((line) => line.x + line.width)) : undefined;
    const drift =
      block.align === "center"
        ? block.ocr && !block.isNew
          ? box.x + box.width / 2
          : (sitsMiddle ?? box.x + box.width / 2)
        : block.align === "right"
          ? block.ocr && !block.isNew
            ? box.x + box.width
            : (sitsRight ?? box.x + box.width)
          : box.x + box.width;
    const inset = block.align === "center" ? 0.5 : 1;
    return placed.map((line) => {
      const x = !sits
        ? line.x
        : block.align === "center"
          ? drift - line.width / 2 + inset
          : block.align === "right"
            ? drift - line.width + inset
            : block.ocr && !block.isNew
              ? box.x
              : line.x;
      // Words read from a picture and set afresh stay inside the room there is for them.
      if (!keep || line.width <= keep.width + 0.5) return within(line, x, measuring);
      const size = own * Math.max(0.04, (keep.width * 0.99) / line.width);
      const width = measuring(line.text) * (size / own);
      const from = block.align === "center" ? drift - width / 2 + inset : block.align === "right" ? drift - width + inset : x;
      return within({ ...line, width, size }, from, measuring);
    });
  };
  const bleed = coverBleed(block);
  const covers: Rect[] = [
    { x: block.x - bleed.x, y: block.y - bleed.top, width: block.width + bleed.x * 2, height: block.height + bleed.top + bleed.bottom },
  ];
  const lines = text.trim() ? justify(block, page, setLines(text, measure, metrics)) : [];
  if (printed.fittedSize !== undefined) for (const line of lines) line.size = own;
  // A replacement that runs longer than its box covers what it runs over.
  const bottom = (lines[lines.length - 1]?.baseline ?? 0) + own * 0.3;
  if (bottom > block.y + block.height + size * 0.35) {
    covers.push({ x: block.x, y: block.y + block.height, width: block.width, height: bottom - block.y - block.height });
  }
  return {
    lines,
    kept: [],
    covers,
    ...(wide ? { wide: true } : {}),
    ...(lines.length && (afresh || (block.ocr && !block.isNew && sits)) ? { reset: true, size: Math.max(...lines.map((line) => line.size ?? own)) } : {}),
  };
}

/**
 * Whether `text` can be set on its printed lines as printed words are: its
 * longest word fits the line it is set on, and a line on its own row has a row
 * below it that is free when the words take more lines than were printed.
 */
function roomToStand(block: TextBlock, page: PageState, text: string, measure: (value: string) => number): boolean {
  const printed = block.lines ?? [];
  if (!printed.length) return false;
  const words = printed.flatMap((line) => line.words ?? []);
  // A word that was printed is measured by the room it was printed in, not
  // by a look-alike face's advances: the matched face is often wider than
  // condensed print, and judging by it alone sends words that stand fine
  // where they were printed off to be set afresh in the wrong place.
  const printedWidths = new Map(words.map((word) => [word.text, word.width] as const));
  const widthOf = (value: string) =>
    value
      .split(/(\s+)/)
      .map((part) => (/^\s+$/.test(part) ? measure(part) : (printedWidths.get(part) ?? measure(part))))
      .reduce((sum, part) => sum + part, 0);
  const longest = Math.max(0, ...text.split(/\s+/).map((word) => printedWidths.get(word) ?? measure(word)));
  const left = words.length ? Math.min(...words.map((word) => word.x)) : block.x;
  const right = words.length ? Math.max(...words.map((word) => word.x + word.width)) : block.x + block.width;
  const alone = standsAlone(block);
  if (longest > (alone ? keptRoom(block, page).width : right - left + block.fontSize * 0.35) * 1.02) return false;
  const pitch = printed.length > 1 ? (printed[printed.length - 1].baseline - printed[0].baseline) / (printed.length - 1) : block.fontSize * block.lineHeight;
  const lines = text.split("\n").reduce((sum, paragraph) => sum + Math.max(1, wrapText(paragraph, right - left + block.fontSize * 0.35, widthOf).length), 0);
  // A line of its own may take one more line under it, where nothing is printed there.
  if (alone && lines > printed.length + 1) return false;
  if (alone && lines > printed.length) {
    const size = block.original?.fontSize ?? block.fontSize;
    const top = printed[printed.length - 1].baseline + size * 0.3;
    const bottom = top + pitch + size * 0.25;
    const inTheWay = page.blocks.some((other) => {
      if (other.id === block.id || other.isNew || !other.text.trim()) return false;
      const theirs = other.lines?.length ? other.lines : [{ x: other.x, baseline: other.y + other.height, width: other.width }];
      return theirs.some((line) => line.baseline + size * 0.25 > top && line.baseline - size * 0.8 < bottom && line.x < right - 1 && line.x + line.width > left + 1);
    });
    if (inTheWay) return false;
  }
  return true;
}

/**
 * Whether a picture block's new words are set on their printed lines, as printed words are: when they can stand
 * there, or when the lines still read as they did. `false` when they have to be set afresh in their place instead.
 */
function keepAsPrinted(block: TextBlock, page: PageState, printed: TextLine[], text: string, measure: (value: string) => number): boolean {
  const stands: boolean = roomToStand(block, page, text, measure) === true;
  const same: boolean = stillPrints(printed, text) === true;
  const keep: boolean = stands === true ? true : same === true;
  return keep;
}

/** Whether the printed lines still read as `text`: nothing in them needs setting again. */
function stillPrints(printed: TextLine[], text: string): boolean {
  const words = printedWords(printed).words;
  return words.map((word) => word.text).join(" ") === text.trim().replace(/\s+/g, " ");
}

/**
 * A picture's own text laid out as kept: the whole of the block is painted out,
 * and its words are set where they were printed. The printed lines in `stand`
 * stand as they were printed, from the first; the rest are set over.
 */
function printedOver(printed: TextLine[], stand: TextLine[]): Layout {
  return { lines: [], set: printed.map(setLineOf), kept: printed, covers: [], over: [], stand: stand.length };
}

/** A printed line as it is set: its words, where they now are. */
function setLineOf(line: TextLine): SetLine {
  return { text: line.text, x: line.x, baseline: line.baseline, width: line.width };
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
  /** How many of the block's words come before the word set in the place of token `from`. */
  const offsetOf = (from: number) => {
    const token = marked ? from + 1 : from;
    const inParagraph = paragraphOf[places[token] ?? 0];
    let counted = 0;
    for (let i = 0; i < token; i += 1) if (paragraphOf[places[i] ?? 0] === inParagraph) counted += 1;
    return counted;
  };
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
  const column = block.align === "left" ? block.column : undefined;
  const right = column ?? block.x + block.width;
  // Spaces are only ever squeezed if the printing squeezed them too.
  const justifiedRoom = (line: number) => (right - xOf(line)) * (overshoot > 0.6 ? 1.015 : 1) + overshoot + 0.6;
  const xOf = (line: number) => {
    const at = printed[Math.min(line, count - 1)];
    if (line === 0 && marked) return lead;
    // Lines past the printed ones line up with the rest, not with an indented first.
    if (line >= count && block.align === "left") {
      return count === 1 && marked ? lead : Math.min(...printed.slice(count > 1 ? 1 : 0).map((each) => each.x));
    }
    return at.x;
  };
  // Where printed words stand centred and at the right, and how far a line under them may run from there.
  const centre = wordsMiddle(block) ?? (count === 1 && block.ocr ? printed[0].x + printed[0].width / 2 : block.x + block.width / 2);
  const leftOf = () => (count > 1 ? Math.min(...printed.map((each) => each.x)) : printed[0].x);
  const rightOf = () => (count > 1 ? Math.max(...printed.map((each) => each.x + each.width)) : printed[0].x + printed[0].width);
  /** The widest a line starting with word `from` may be set. */
  const limit = (line: number, from: number) => {
    // A column's edge is known, so it needs no slack but what measuring is out by.
    if (column !== undefined && (block.justified || !alone(from))) {
      return block.justified ? justifiedRoom(line) : right - xOf(line) + overshoot + size * 0.05;
    }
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
    // A line under the printed ones is set in the column they stand in.
    if (block.align === "center") return line < count ? block.width + slack : 2 * Math.min(centre - leftOf(), rightOf() - centre);
    if (block.align !== "left") return block.width + slack;
    return block.justified ? justifiedRoom(line) : right + slack - xOf(line);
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
    // New lines of a centred heading go under its words, not under the middle of a padded-out box.
    const under = centre;
    if (block.align === "center") x = (line < count ? at.x + at.width / 2 : under) - natural / 2;
    if (block.align === "right") x = (line < count ? at.x + at.width : right) - natural;
    const ends = to >= tokens.length || tokens[to].breaks > 0;
    const spread =
      block.justified && block.align === "left" && !ends && stretchable(natural, right - x)
        ? spreadTo(value, natural, right - x, size)
        : undefined;
    const offset = offsetOf(from);
    layout.lines.push({
      text: value,
      x,
      baseline,
      width: spread === undefined ? natural : right - x,
      spread,
      word: from,
      ...(offset ? { offset } : {}),
    });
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
  /** A picture's lettering, for words set where printed words were: how wide they are, and the space between them. */
  print?: { measure: (value: string) => number; space?: number };
  /** The width of words set bold or italic in a block that isn't. */
  styled?: (value: string, look: { bold?: boolean; italic?: boolean }) => number;
  /** The text set at another size, for text that has to shrink to stay in its place. */
  measured?: (size: number) => Omit<Setting, "measured"> | Promise<Omit<Setting, "measured">>;
};


/**
 * A block's box, but no wider than what was printed there and the space
 * beside it that is free: nothing printed on its rows stands in that space,
 * and no frame's side or panel's end does, where `limit` says.
 */
export function roomBeside(page: PageState, block: TextBlock): { left: number; right: number } {
  const box = textBox(block, page);
  const size = block.original?.fontSize ?? block.fontSize;
  const lines = block.lines ?? [];
  const words = lines.flatMap((line) => line.words ?? []);
  const left = words.length ? Math.min(...words.map((word) => word.x)) : block.x;
  const right = words.length ? Math.max(...words.map((word) => word.x + word.width)) : block.x + block.width;
  const top = lines.length ? Math.min(...lines.map((line) => line.baseline - size * 0.9)) : block.y;
  const bottom = lines.length ? Math.max(...lines.map((line) => line.baseline + size * 0.25)) : block.y + block.height;
  let from = Math.min(box.x, left);
  let to = Math.max(box.x + box.width, right);
  for (const other of page.blocks) {
    if (other === block || other.id === block.id || !other.text.trim() || !other.lines?.length) continue;
    for (const line of other.lines) {
      if (line.baseline + size * 0.25 <= top || line.baseline - size * 0.8 >= bottom) continue;
      if (line.x + line.width <= block.x + 1) from = Math.max(from, line.x + line.width + size * 0.3);
      if (line.x >= block.x + block.width - 1) to = Math.min(to, line.x - size * 0.3);
    }
  }
  if (block.limit && !block.isNew) {
    from = Math.max(from, Math.min(left, block.limit.left));
    to = Math.min(to, Math.max(right, block.limit.right));
  }
  return { left: Math.min(from, left), right: Math.max(to, right) };
}

/** The size a block's letters are drawn at. */
export const displaySizeOf = (block: TextBlock): number => block.displaySize ?? block.fontSize;

/**
 * The words read from a picture that could not stand on their printed lines, set afresh in their place. They are set
 * in the size chosen for the block, in the face chosen for it, and measured as they are drawn: a size chosen is used
 * as it is, and otherwise each line is set as small as keeps it to the room printed words have, where it is placed.
 */
function afreshSetting(block: TextBlock, given: Setting): { set: TextBlock; setting: Setting } {
  return { set: { ...block, reset: true, displaySize: undefined, fittedSize: undefined }, setting: given };
}

/** The box a block read from a picture is set in: around its printed words, which its own box is padded out from. */
function wordsBox(block: TextBlock): { x: number; width: number } {
  const words = (block.lines ?? []).flatMap((line) => line.words ?? []);
  if (!block.ocr || block.isNew || !words.length) return { x: block.x, width: block.width };
  const left = Math.min(...words.map((word) => word.x));
  const right = Math.max(...words.map((word) => word.x + word.width));
  return { x: left, width: Math.max(1, right - left) };
}

/**
 * The room a picture's name or heading is kept to: as wide as its printed
 * words and the block's own box, but no wider than the free space beside
 * them, or than a frame's side or a panel's end where `limit` says.
 */
export function keptRoom(block: TextBlock, page: PageState): { left: number; right: number; width: number } {
  if (block.isNew) return { left: block.x, right: block.x + block.width, width: block.width };
  const own = block.original?.fontSize ?? block.fontSize;
  const slack = own * 0.35;
  const words = (block.lines ?? []).flatMap((line) => line.words ?? []);
  const left = words.length ? Math.min(...words.map((word) => word.x)) : block.x;
  const right = words.length ? Math.max(...words.map((word) => word.x + word.width)) : block.x + block.width;
  const beside = block.ocr && !block.isNew ? roomBeside(page, block) : { left: -Infinity, right: Infinity };
  const limit = block.limit;
  let start = Math.max(Math.min(left - slack / 2, block.align === "right" ? block.x : left - slack / 2), beside.left, limit?.left ?? -Infinity);
  let end = Math.min(Math.max(right + slack / 2, block.align === "left" ? block.x + block.width + slack : right + slack / 2), beside.right, limit?.right ?? Infinity);
  // Printed words set afresh keep to the room printed words have, and never run nearer the page's edge than its margin.
  if (block.reset === true && block.ocr) {
    const edge = Math.min(marginOf(page), own);
    start = Math.max(start, edge, limit?.left ?? -Infinity);
    end = Math.min(end, page.width - edge, limit?.right ?? Infinity);
  }
  return { left: start, right: Math.max(start + 1, end), width: Math.max(1, Math.max(start + 1, end) - start) };
}

/** A block with the new text set smaller to stay in its place, where it doesn't fit as it is. */
async function fittedBlock(block: TextBlock, page: PageState, setting: Setting): Promise<TextBlock> {
  const printed = block.original;
  const { text, measure, metrics, measured } = setting;
  const at = (size: number) => Promise.resolve(measured!(size));
  // A size the user chose stays as chosen.
  if (!measured || !printed || block.isNew || !text.trim() || (block.fontSize !== printed.fontSize && block.fontSize !== block.autoSize)) return block;
  const own = block.fontSize;
  const large = own >= 1.4 * bodySize(page) || own >= 0.045 * Math.max(page.width, page.height);
  const room = textBox(block, page).width;
  // Text read from a picture is also kept to the space beside what was printed there.
  const beside = block.ocr && !block.isNew ? roomBeside(page, block) : { left: -Infinity, right: Infinity };
  if (!large || block.justified || block.column !== undefined) {
    // Text that wraps shrinks only when one word alone won't fit its line.
    const longest = Math.max(0, ...text.split(/\s+/).map(measure));
    if (longest <= room * 1.01) return block;
    const smaller = (room * 0.99) / longest;
    return { ...block, fittedSize: Math.max(0.5, smaller) * own };
  }
  // A name or heading printed on one line is kept on one, rather than wrapping over what is under it.
  const count = printedLineCount(block);
  if (count === 0) return block;
  const setAt = (size: number) => ({ ...block, fontSize: size, original: printed });
  if (setAsPrinted(block) && block.lines?.length && layoutChanged(block, page, text, measure, metrics).kept.length) return block;
  const lines = placeLines(setAt(own), page, text, measure, metrics);
  // A centred heading's box may be padded out with paper; it must not spill past its printed words by more than a word.
  const words = block.ocr ? block.lines?.flatMap((line) => line.words ?? []) ?? [] : [];
  const held =
    words.length && block.align === "center"
      ? (() => {
          const left = Math.min(...words.map((word) => word.x));
          const right = Math.max(...words.map((word) => word.x + word.width));
          return { left: left - own * 0.6, right: right + own * 0.6 };
        })()
      : { left: -Infinity, right: Infinity };
  // Its printed words and the free space beside them: a longer name runs into that space before it is set smaller.
  const kept = keptRoom(block, page);
  const fits = (lines: PlacedLine[]) =>
    lines.length <= count &&
    lines.every(
      (line) =>
        line.width <= Math.max(room, kept.width) * 1.01 &&
        line.x >= Math.max(beside.left, held.left, kept.left) - 0.5 &&
        line.x + line.width <= Math.min(beside.right, held.right, kept.right) + 0.5,
    );
  if (fits(lines)) return block;
  // The size at which it takes as many lines as was printed, or as wide as there is room for, if less. A name
  // is set as small as that must be, rather than left as printed for words that would not fit anywhere.
  let low = block.ocr ? 0.04 : 0.2;
  let high = 1;
  // Taken in order: the fonts are already to hand after the first of them.
  for (let step = 0; step < 10; step += 1) {
    const middle = (low + high) / 2;
    const smaller = await at(own * middle);
    const lines = placeLines(setAt(own * middle), page, text, smaller.measure, smaller.metrics);
    if (fits(lines)) low = middle;
    else high = middle;
  }
  let size = low;
  const whole = !text.includes("\n") ? measure(text) : 0;
  const across = Math.max(room, kept.width);
  if (whole > across * 1.01) size = Math.min(size, Math.max(low, (across * 0.99) / whole));
  return size < 0.995 ? { ...block, fittedSize: size * own } : block;
}

/** What a block's printed line takes up, as far as the page's paper round it must be made bare. */
export function printedLineCover(block: TextBlock): (line: TextLine) => Rect {
  const own = block.original?.fontSize ?? block.fontSize;
  return (line) => {
    const top = line.top ?? line.baseline - own * 0.8;
    const bottom = line.height !== undefined ? top + line.height : line.baseline + own * 0.25;
    const up = clamp(line.baseline - top, own * 0.76, own);
    const down = clamp(bottom - line.baseline, own * 0.22, own * 0.33);
    const side = Math.max(1.5, own * 0.18);
    // In tightly set text the cover stops short of the lines either side,
    // whose letters it would otherwise clip as this line comes out.
    const lines = block.lines ?? [];
    const at = lines.indexOf(line);
    let y0 = line.baseline - up;
    let y1 = line.baseline + down;
    const above = at > 0 ? lines[at - 1] : undefined;
    const below = at >= 0 && at + 1 < lines.length ? lines[at + 1] : undefined;
    if (below) y1 = Math.min(y1, (below.top ?? below.baseline - own * 0.8) - own * 0.02);
    if (above) y0 = Math.max(y0, (above.top ?? above.baseline - own * 0.8) + (above.height ?? own * 0.3) + own * 0.02);
    if (y1 - y0 < own * 0.35) {
      y0 = line.baseline - up;
      y1 = line.baseline + down;
    }
    return { x: line.x - side, y: y0, width: line.width + side * 2, height: y1 - y0 };
  };
}

/**
 * The blocks read from a picture whose new words are set afresh in their
 * place, and those new words as they are set smaller to stay in it.
 */
export function fittedResets(page: PageState, layouts: Map<string, Layout>): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const block of page.blocks) {
    const layout = layouts.get(block.id);
    if (!layout?.reset || !block.ocr || block.isNew || !block.edited) continue;
    const own = block.fontSize;
    const size = layout.lines[0]?.size;
    sizes.set(block.id, size !== undefined && size < own * 0.995 ? size : own);
  }
  return sizes;
}

/** The blocks of `page` with the new words of its pictures set at the size they are set afresh in. */
export function withResets(page: PageState, resets: Map<string, number>): PageState {
  if (!resets.size) return page;
  return { ...page, blocks: page.blocks.map((block) => (resets.has(block.id) ? { ...block, reset: true, fittedSize: resets.get(block.id) } : block)) };
}

/** A block whose words are set at `size`: as it was, or as it was printed there, where that is another size. */
export function blockAtSize(block: TextBlock, size: number): TextBlock {
  if (size === block.fontSize) return block;
  // Set afresh, the block's printed words are still there: they are measured in the size they were printed in.
  if (block.reset === true) return { ...block, fontSize: size };
  return block.ocr && block.original ? { ...block, fontSize: size, original: { ...block.original, fontSize: size } } : { ...block, fontSize: size };
}

const measureIn = (setting: Omit<Setting, "measured">, text: string) => setting.measure(text);

/** How many lines a block's words were printed on, each paragraph counting at least one. */
function printedLineCount(block: TextBlock): number {
  const lines = block.lines ?? [];
  if (!lines.length) return block.originalText.trim() ? 1 : 0;
  let count = 1;
  for (let index = 1; index < lines.length; index += 1) {
    const was = lines[index - 1].text;
    const hyphen = /[-‐‑]$/.test(was) && /^[a-zà-ÿ]/.test(lines[index].text);
    if (!hyphen) count += 1;
  }
  return count;
}

/**
 * How much a changed block's words must shrink to stay where they were printed.
 * A name or heading given longer words shrinks onto its one line, rather than
 * running off the page or wrapping over what is under it. Other text wraps,
 * and shrinks only when one word alone won't fit. `width` measures in points.
 */
export function fitOf(block: TextBlock, page: PageState, width: (text: string) => number): number {
  const printed = block.original;
  // A size the user chose stays as chosen.
  if (!printed || block.ocr || block.isNew) return 1;
  if (block.fontSize !== printed.fontSize && block.fontSize !== block.autoSize) return 1;
  const text = block.text.trim();
  const large = block.fontSize >= 1.4 * bodySize(page) || block.fontSize >= 0.045 * Math.max(page.width, page.height);
  const whole = large && (block.lines?.length ?? 1) === 1 && !block.justified && block.column === undefined && !text.includes("\n");
  const longest = Math.max(0, ...(whole ? [text] : text.split(/\s+/)).map(width));
  // Text that wraps in its own box is set smaller whole, so that it takes no more lines than it did.
  const lines = block.lines ?? [];
  if (!whole && lines.length > 1 && !text.includes("\n")) {
    const last = lines[lines.length - 1];
    const pitch = last.baseline - lines[0].baseline;
    const first = lines[0].baseline;
    // No lower than a line's own height below where the printed words ended.
    const room = Math.max(1, lines.length + Math.floor((block.y + block.height + printed.fontSize * 0.25 - first - pitch) / Math.max(1, pitch))) * pitch;
    const wrapped = wrapText(text, textBox(block, page).width, width).length * pitch;
    // Past half size it is better to take the room there is.
    if (wrapped > room + 0.5 && room / wrapped >= 0.5) return room / wrapped;
  }
  // A name or heading printed on one line is kept to its printed words and the free space beside them, and set
  // as small as it must be to stay on that line, however long the new words are.
  if (whole && block.ocr) {
    const kept = keptRoom(block, page).width;
    return longest > kept * 1.01 ? Math.max(0.04, (kept * 0.99) / longest) : 1;
  }
  const room = textBox(block, page).width;
  // Past half size it is better to wrap.
  return longest > room * 1.01 ? Math.max(0.5, (room * 0.99) / longest) : 1;
}

/** The size most of the page's letters are printed in. */
function bodySize(page: PageState): number {
  const printed = page.blocks
    .filter((block) => !block.isNew && block.original)
    .map((block) => ({ size: block.original!.fontSize, letters: block.originalText.length }))
    .sort((a, b) => a.size - b.size);
  let left = printed.reduce((sum, each) => sum + each.letters, 0) / 2;
  return printed.find((each) => (left -= each.letters) <= 0)?.size ?? 0;
}



const letterCount = (text: string) => text.match(/\S+/g)?.length ?? 0;

/** Each block's setting, measured at the size its text is shrunk to where it has to be. */

// A paragraph with bold or italic words in it is several blocks too, and has
// to be flowed as one.

/** One printed line of a block. */
type Segment = { block: TextBlock; line: TextLine; at: number };
/** Segments side by side on a printed line, left to right. */
type Row = Segment[];

const endOf = (segment: Segment) => segment.line.x + segment.line.width;
const startOfRow = (row: Row) => row[0].line.x;
const endOfRow = (row: Row) => endOf(row[row.length - 1]);
const baselineOfRow = (row: Row) => row[0].line.baseline;

function printedRows(page: PageState): Row[] {
  const segments = page.blocks
    .filter((block) => !block.isNew && !block.ocr && block.lines?.length)
    .flatMap((block) => block.lines!.map((line, at) => ({ block, line, at })))
    // Dot leaders give way rather than move along.
    .filter(({ line }) => !/^[\s.·…_]*$/.test(line.text))
    .sort((a, b) => a.line.x - b.line.x);
  const rows: Row[] = [];
  for (const segment of segments) {
    const size = printedSize(segment.block);
    // Runs within a line are single lines; more starting side by side are columns.
    const row =
      segment.block.lines!.length === 1 &&
      rows.find((each) => {
        const last = each[each.length - 1];
        const gap = segment.line.x - endOf(last);
        return Math.abs(segment.line.baseline - last.line.baseline) < size * 0.2 && gap > -size * 0.3 && gap < size * 1.2;
      });
    if (row) row.push(segment);
    else rows.push([segment]);
  }
  return rows.sort((a, b) => baselineOfRow(a) - baselineOfRow(b) || startOfRow(a) - startOfRow(b));
}

/** The row the paragraph's last one wraps onto, if it does. */
function followerOf(paragraph: Row[], rows: Row[], taken: Set<Row>): Row | undefined {
  const above = paragraph[paragraph.length - 1];
  const size = printedSize(above[0].block);
  const left = paragraph.length > 1 ? Math.min(...paragraph.slice(1).map(startOfRow)) : undefined;
  const below = rows.find((row) => {
    if (taken.has(row) || baselineOfRow(row) < baselineOfRow(above) + size * 0.5) return false;
    if (left !== undefined) return Math.abs(startOfRow(row) - left) < size * 0.5;
    // The first line may be indented.
    const indent = startOfRow(above) - startOfRow(row);
    return indent > -size * 0.5 && indent < size * 5;
  });
  if (!below) return undefined;
  const next = below[0].line.text;
  const gap = baselineOfRow(below) - baselineOfRow(above);
  const pitch = paragraph.length > 1 ? baselineOfRow(above) - baselineOfRow(paragraph[paragraph.length - 2]) : undefined;
  const sameBlock = below[0].block === above[above.length - 1].block;
  const text = above.map((segment) => segment.line.text).join(" ");
  const readsOn = /[\p{Ll}\p{N},]$/u.test(text) && /^\p{Ll}/u.test(next);
  if (pitch === undefined ? gap > size * (readsOn || sameBlock ? 3 : 1.9) : Math.abs(gap - pitch) > pitch * 0.12) return undefined;
  if (sameBlock) return below;

  if (Math.abs(printedSize(below[0].block) - size) > size * 0.1) return undefined;
  if (/^\s*(?:[•▪◦‣·●○]|[-–—]\s|\d{1,2}[.)]\s)/.test(next) || below[0].line.lead !== undefined) return undefined;
  // Only a long line with no room for the next word was wrapped there.
  if (endOfRow(above) - startOfRow(above) < size * 12) return undefined;
  const right = Math.max(endOfRow(below), ...paragraph.map(endOfRow));
  const word = next.split(" ")[0];
  const wanted = (below[0].line.width * word.length) / Math.max(1, next.length);
  if (right - endOfRow(above) - size * 0.25 > wanted) return undefined;
  if (/[.!?:]["'”’)]?$/.test(text) && !/^\p{Ll}/u.test(next) && right - endOfRow(above) > size * 1.5) return undefined;
  return below;
}

/**
 * The printed text that has to be set together because part of it changed:
 * paragraphs of several blocks, and single lines of several runs.
 */
function changedFlows(page: PageState): Row[][] {
  const rows = printedRows(page);
  const flows: Row[][] = [];
  const taken = new Set<Row>();
  const flowed = new Set<TextBlock>();
  for (const head of rows) {
    if (taken.has(head)) continue;
    const paragraph = [head];
    taken.add(head);
    for (let next = followerOf(paragraph, rows, taken); next; next = followerOf(paragraph, rows, taken)) {
      paragraph.push(next);
      taken.add(next);
    }
    const segments = paragraph.flat();
    const blocks = [...new Set(segments.map((segment) => segment.block))];
    const whole = blocks.every((block) => segments.filter((each) => each.block === block).length === block.lines!.length);
    if (paragraph.length < 2 || blocks.length < 2 || !whole) continue;
    blocks.forEach((block) => flowed.add(block));
    if (blocks.some((block) => block.edited)) flows.push(paragraph);
  }
  for (const row of rows) {
    if (row.length < 2 || row.some(({ block }) => flowed.has(block) || block.lines!.length > 1)) continue;
    if (row.some(({ block }) => block.edited)) flows.push([row]);
  }
  return flows;
}

/** The changed text that now ends higher or lower than it was printed. */
export function growthsOf(page: PageState, layouts: Map<string, Layout>, sizes?: Map<string, number>): Growth[] {
  // Text that flows from block to block ends where the last of them does.
  const groups = changedFlows(page).map((rows) => [...new Set(rows.flat().map((segment) => segment.block))]);
  const grouped = new Set(groups.flat());
  for (const block of retypedBlocks(page)) if (!grouped.has(block)) groups.push([block]);
  return groups.flatMap((blocks) => {
    const baselines = blocks.flatMap((block) => {
      const layout = layouts.get(block.id);
      return layout ? [...layout.lines, ...layout.kept] : [];
    });
    const lowered = Math.max(0, ...blocks.map((block) => block.fontSize - (sizes?.get(block.id) ?? block.fontSize)));
    return growthOf(blocks, baselines, lowered) ?? [];
  });
}

/** The changed text set smaller than its size says, so that it stays where it was printed. */
export function fittedSizes(page: PageState, layouts: Map<string, Layout>): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const block of retypedBlocks(page)) {
    const lines = layouts.get(block.id)?.lines ?? [];
    if (!lines.length) continue;
    // How far the next line of the block below it drops.
    const own = block.original?.fontSize ?? block.fontSize;
    const size = lines[0].size;
    if (size !== undefined && size < own * 0.995) sizes.set(block.id, size);
  }
  // Words of a picture set afresh in their place: as small as they must be to keep to their line.
  for (const [id, size] of fittedResets(page, layouts)) {
    const block = page.blocks.find((each) => each.id === id);
    if (block && size < block.fontSize * 0.995) sizes.set(id, size);
  }
  return sizes;
}

/**
 * The blocks of the PDF's own text whose changed words are set again, with
 * those that the new words run on into.
 */
export function retypedBlocks(page: PageState): TextBlock[] {
  const chosen = changedBlocks(page);
  const overrun = overrunOf(page, chosen, changedFlows(page), NO_SHIFTS);
  const blocks = new Set([...chosen, ...overrun]);
  return page.blocks.filter((block) => blocks.has(block));
}

/** The changed blocks alone, without whatever their new words run on into. */
function changedBlocks(page: PageState): TextBlock[] {
  const blocks = new Set(page.blocks.filter((block) => block.edited && !block.isNew && (!block.ocr || Boolean(block.original && block.lines?.length))));
  for (const { block } of changedFlows(page).flat(2)) blocks.add(block);
  return page.blocks.filter((block) => blocks.has(block));
}

/** Blocks of the PDF's own text that a changed paragraph now sets lines across, where the page has moved. */
export function overrunBlocks(page: PageState, shifts: Shift[] = NO_SHIFTS): Set<TextBlock> {
  return overrunOf(page, changedBlocks(page), changedFlows(page), shifts);
}

/**
 * The words a changed paragraph has run on into: a paragraph that now takes
 * more lines than it was printed in sets them where the block below it was.
 * That block is set again as printed, from where the line before it ends, and
 * what follows it comes after that. `shifts` are where the page has already
 * moved to make room for other changed text.
 */
function overrunOf(page: PageState, chosen: TextBlock[], flows: Row[][], shifts: Shift[]): Set<TextBlock> {
  const overrun = new Set<TextBlock>();
  if (!chosen.length) return overrun;
  const flowed = new Set<TextBlock>();
  for (const rows of flows) for (const { block } of rows.flat()) flowed.add(block);
  const own = chosen.filter((block) => !flowed.has(block) && !block.ocr && block.edited && block.lines?.length);
  const paragraphs = flows.filter((rows) => rows.length > 1 && rows.some((row) => row.some(({ block }) => block.edited)));
  if (!own.length && !paragraphs.length) return overrun;

  // The page's own text, each block's printed lines where they now are.
  const printedNow = new Map<TextBlock, TextLine[]>();
  for (const block of page.blocks) {
    if (block.isNew || block.ocr || !block.lines?.length) continue;
    printedNow.set(block, block.lines.map((line) => printedLineAt(block, line, shifts)));
  }

  /** A run of printed lines' column: from its left edge to where its furthest line ends. */
  const columnOf = (lines: TextLine[], block?: TextBlock) => ({
    x0: Math.min(...lines.map((line) => line.x)),
    x1: Math.max(...lines.map((line) => line.x + line.width), block?.column ?? 0),
  });

  /** The blocks whose printed line a line set at `level`, across `column`, runs over. */
  const under = (level: number, column: { x0: number; x1: number }, except: Set<TextBlock>): Array<{ block: TextBlock; line: TextLine }> => {
    const hits: Array<{ block: TextBlock; line: TextLine }> = [];
    for (const [block, lines] of printedNow) {
      if (except.has(block)) continue;
      for (const line of lines) {
        const size = block.original?.fontSize ?? block.fontSize;
        const top = line.baseline - size * 0.78;
        const bottom = line.baseline + size * 0.3;
        if (level <= top || level >= bottom) continue;
        if (line.x >= column.x1 - 1 || line.x + line.width <= column.x0 + 1) continue;
        hits.push({ block, line });
        break;
      }
    }
    return hits;
  };

  /** What is printed in `column` from `cut` down, moved by `delta`. */
  const pushed = (cut: number, delta: number, column: { x0: number; x1: number }) => {
    if (delta <= 0.01) return;
    for (const [block, lines] of printedNow) {
      const own = block.original?.fontSize ?? block.fontSize;
      printedNow.set(
        block,
        lines.map((line) => {
          const middle = line.x + line.width / 2;
          if (middle < column.x0 - 2 || middle > column.x1 + 2) return line;
          if (line.baseline - own * 0.9 < cut - 0.01) return line;
          return { ...line, baseline: line.baseline + delta, ...(line.top === undefined ? {} : { top: line.top + delta }) };
        }),
      );
    }
  };

  /**
   * New lines set down from `last`, a line's pitch apart, over what is printed
   * under them. Words they run over are taken in and set on below, and what
   * comes after those moves down in turn.
   */
  const run = (
    last: number,
    pitch: number,
    more: number,
    column: { x0: number; x1: number },
    ownBlocks: Set<TextBlock>,
  ) => {
    let level = last;
    let edge = column.x1;
    for (let n = 1; n <= more; n += 1) {
      level += pitch;
      const hits = under(level, { x0: column.x0, x1: edge }, ownBlocks);
      if (!hits.length) continue;
      const taken = new Set<TextBlock>();
      for (const { block: hit, line } of hits) {
        if (overrun.has(hit) || flowed.has(hit) || ownBlocks.has(hit)) continue;
        overrun.add(hit);
        taken.add(hit);
        const own = hit.original?.fontSize ?? hit.fontSize;
        const hitColumn = columnOf(printedNow.get(hit) ?? [], hit);
        // Down past the new line, and a line's own pitch on, as they were printed under each other.
        const gap = Math.max(0, level - line.baseline + pitch);
        pushed(line.baseline - own * 0.9, gap, hitColumn);
      }
      if (!taken.size) continue;
      // The new words run on under the block they ran into, and may take the room beside it too.
      const stops = [...taken].flatMap((hit) => (printedNow.get(hit) ?? []).map((line) => line.baseline));
      level = Math.max(level, ...stops);
      for (const hit of taken) for (const line of printedNow.get(hit) ?? []) edge = Math.max(edge, line.x + line.width);
    }
  };

  // Words in a paragraph set from block to block: as many more lines as the words grew.
  for (const rows of paragraphs) {
    const blocks = [...new Set(rows.flat().map((segment) => segment.block))];
    const printed = blocks.flatMap((block) => block.lines ?? []);
    if (!printed.length) continue;
    const size = printedSize(blocks[0]);
    const printedBaselines = printed.map((line) => printedLineAt(blocks.find((block) => block.lines?.includes(line))!, line, shifts).baseline);
    const last = Math.max(...printedBaselines);
    const pitch = printedBaselines.length > 1 ? (last - Math.min(...printedBaselines)) / (printedBaselines.length - 1) : size * (blocks[0].lineHeight || 1.2);
    const before = printed.reduce((sum, line) => sum + line.text.length, 0);
    const now = blocks.reduce((sum, block) => sum + block.text.length, 0);
    const more = now > before ? Math.ceil((printed.length * (now / Math.max(1, before))) + 0.15) - printed.length : 0;
    if (more <= 0) continue;
    run(last, pitch, Math.min(60, more), columnOf(printed), new Set(blocks));
  }

  for (const block of own) {
    const lines = printedNow.get(block) ?? [];
    if (!lines.length) continue;
    const baselines = lines.map((line) => line.baseline);
    const last = Math.max(...baselines);
    const pitch = baselines.length > 1 ? (last - Math.min(...baselines)) / (baselines.length - 1) : block.fontSize * (block.lineHeight || 1.2);
    const column = columnOf(lines, block);
    const room = Math.max(1, column.x1 - column.x0);
    const estimate = block.text.replace(/\r/g, "").split("\n").reduce((sum, paragraph) => sum + Math.max(1, Math.ceil((paragraph.length * block.fontSize * 0.5) / room)), 0);
    if (estimate <= lines.length || block.text.length * block.fontSize * 0.5 <= room * 0.98) continue;
    run(last, pitch, Math.min(60, estimate - lines.length), column, new Set([block]));
  }
  return overrun;
}

/**
 * Where a printed line of the PDF's own text is once `shifts` have moved the
 * page: words above it that took more lines than they were printed in push
 * everything under them down the column.
 */
function printedLineAt(block: TextBlock, line: TextLine, shifts: Shift[]): TextLine {
  if (!shifts.length) return line;
  const middle = line.x + line.width / 2;
  const by = shiftAt(shifts, middle, line.baseline) + shiftAt(shifts, middle, line.baseline - block.fontSize * 0.5);
  if (!by) return line;
  return { ...line, baseline: line.baseline + by, ...(line.top === undefined ? {} : { top: line.top + by }) };
}

/** A word of a paragraph set in several blocks. */
type FlowWord = Token & {
  block: TextBlock;
  /** Its place among the block's words. */
  index: number;
  /** The space before it, in points. */
  gap: number;
};

/** Reflow a paragraph of several blocks from the first change, each word in its own block's style. */
function flowParagraph(page: PageState, rows: Row[], settingOf: (block: TextBlock) => Setting): Array<[string, Layout]> {
  const segments = rows.flat();
  const blocks = [...new Set(segments.map((segment) => segment.block))];
  const size = printedSize(blocks[0]);
  /** Words closer than this were printed as one. */
  const glued = size * 0.08;

  const rowOf = (block: TextBlock, line: number) =>
    rows.findIndex((row) => row.some((segment) => segment.block === block && segment.at === line));
  /** Rows that begin with the rest of a word hyphenated above, which can't be parted from it. */
  const carried = new Set<number>();
  const printed: Array<{ block: TextBlock; text: string; row: number }> = blocks.flatMap((block) => {
    const { words, split } = printedWords(block.lines!);
    for (const line of split) carried.add(rowOf(block, line));
    return words.map(({ text, line }) => ({ block, text, row: rowOf(block, line) }));
  });
  const words: FlowWord[] = blocks.flatMap((block, index) => {
    const { text, measure } = settingOf(block);
    const tokens = tokensOf(text);
    let lead = measure(" ");
    const before = segments.filter((segment) => segment.block === blocks[index - 1]).pop();
    const first = segments.find((segment) => segment.block === block)!;
    // The printed space between two runs, or an ordinary one across a line break.
    if (before && Math.abs(before.line.baseline - first.line.baseline) < size * 0.2) lead = Math.max(0, first.line.x - endOf(before));
    else if (/^[,.;:!?%)\]}’”]/.test(tokens[0]?.text ?? "")) lead = 0;
    return tokens.map((token, at) => ({ ...token, block, index: at, gap: at === 0 ? lead : measure(" ") }));
  });

  const widthOf = (word: FlowWord) => settingOf(word.block).measure(word.text);
  const first = startOfRow(rows[0]);
  const left = Math.min(...rows.slice(1).map(startOfRow));
  const right = Math.max(...rows.map(endOfRow), ...blocks.map((block) => block.column ?? 0));
  const inner = rows.slice(0, -1);
  const justified =
    inner.every((row) => endOfRow(row) > right - 1.5) &&
    (rows.length > 2 ||
      inner.some((row) => row.some(({ block, line }) => line.width > settingOf(block).measure(line.text) * 1.015)));
  // Printed spaces between runs are already stretched; start from ordinary ones.
  if (justified) for (const word of words) if (word.gap >= glued) word.gap = settingOf(word.block).measure(" ");
  const pitch = (baselineOfRow(rows[rows.length - 1]) - baselineOfRow(rows[0])) / (rows.length - 1);
  const baselineOf = (n: number) =>
    n < rows.length ? baselineOfRow(rows[n]) : baselineOfRow(rows[rows.length - 1]) + pitch * (n - rows.length + 1);
  const startOf = (n: number) => (n === 0 ? first : left);
  // Spaces are only ever squeezed if the printing squeezed them too.
  const squeezes = rows.some((row) => row.some(({ block, line }) => line.width < settingOf(block).measure(line.text) - 0.6));
  const room = (n: number) =>
    justified ? (right - startOf(n)) * (squeezes ? 1.015 : 1) + 0.6 : right + size * 0.35 - startOf(n);

  const reads = (word: FlowWord, at: number) => printed[at]?.block === word.block && printed[at].text === word.text;
  const changes = [
    words.findIndex((word, at) => !reads(word, at)),
    words.length < printed.length ? words.length : -1,
    // A block set in another size or colour is new from its first word.
    ...blocks
      .filter((block) => block.edited && (!setAsPrinted(block) || block.color !== block.original?.color))
      .map((block) => words.findIndex((word) => word.block === block)),
  ].filter((at) => at >= 0);
  const change = changes.length ? Math.min(...changes) : words.length;
  // The line holding the word before the change may now take more.
  let from = change > 0 ? printed[Math.min(change, printed.length) - 1].row : 0;
  while (from > 0 && (carried.has(from) || !printed.some((word) => word.row === from))) from -= 1;

  /** Whether everything from word `at` reads as printed from row `n` down. */
  const asPrintedFrom = (at: number, n: number) => {
    const start = printed.findIndex((word) => word.row === n);
    return (
      start >= 0 &&
      !carried.has(n) &&
      words.length - at === printed.length - start &&
      words.slice(at).every((word, i) => reads(word, start + i) && setAsPrinted(word.block) && word.breaks === 0)
    );
  };

  const set: Array<{ row: number; words: FlowWord[] }> = [];
  let cursor = printed.findIndex((word) => word.row === from);
  let row = from;
  let resumes = rows.length;
  while (cursor >= 0 && cursor < words.length) {
    if (row > from && row < rows.length && asPrintedFrom(cursor, row)) {
      resumes = row;
      break;
    }
    let end = cursor;
    let width = 0;
    while (end < words.length && (end === cursor || words[end].breaks === 0)) {
      // Words printed as one go to the next line together.
      let stop = end + 1;
      while (stop < words.length && words[stop].breaks === 0 && words[stop].gap < glued) stop += 1;
      const more = words.slice(end, stop).reduce((sum, word, i) => sum + widthOf(word) + (end + i > cursor ? word.gap : 0), 0);
      if (end > cursor && width + more > room(row)) break;
      width += more;
      end = stop;
    }
    set.push({ row, words: words.slice(cursor, end) });
    cursor = end;
    row += Math.max(1, words[cursor]?.breaks ?? 1);
  }

  const layouts = new Map<TextBlock, Layout>(blocks.map((block) => [block, { lines: [], kept: [], covers: [] }]));
  const kept = new Set<TextLine>();
  const stayed = new Set<Segment>(segments.filter((segment) => {
    const at = rows.findIndex((each) => each.includes(segment));
    return at < from || at >= resumes;
  }));
  const around = (x0: number, x1: number, baseline: number): Rect => ({
    x: x0,
    y: baseline - size * 0.82,
    width: x1 - x0,
    height: size * 1.1,
  });

  for (const [index, line] of set.entries()) {
    const start = startOf(line.row);
    const baseline = baselineOf(line.row);
    const natural = line.words.reduce((sum, word, i) => sum + widthOf(word) + (i ? word.gap : 0), 0);
    const spaces = line.words.filter((word, i) => i > 0 && word.gap >= glued).length;
    const ends = index === set.length - 1 ? resumes === rows.length : set[index + 1].words[0].breaks > 0;
    const spread =
      justified && !ends && spaces && stretchable(natural, right - start)
        ? Math.max((right - start - natural) / spaces, -size * 0.12)
        : 0;
    let x = start;
    for (let i = 0; i < line.words.length; ) {
      const { block } = line.words[i];
      let j = i;
      while (j < line.words.length && line.words[j].block === block) j += 1;
      if (i > 0) x += line.words[i].gap + (line.words[i].gap >= glued ? spread : 0);
      const run = line.words.slice(i, j);
      const text = join(run);
      const width = settingOf(block).measure(text) + spread * (run.length - 1);
      const same = rows[line.row]?.find(
        (segment) =>
          segment.block === block &&
          !block.edited &&
          segment.line.text === text &&
          Math.abs(segment.line.x - x) < 0.75 &&
          // Spaced the same, too, or what follows would be set over it.
          (!justified || Math.abs(segment.line.width - width) < 0.75),
      );
      if (same) stayed.add(same);
      else {
        layouts.get(block)!.lines.push({ text, x, baseline, width, spread: spread || undefined, word: run[0].index });
        layouts.get(block)!.covers.push(around(x, x + width, baseline));
      }
      x += width;
      i = j;
    }
  }

  for (const [n, printedRow] of rows.entries()) {
    for (const [index, segment] of printedRow.entries()) {
      const layout = layouts.get(segment.block)!;
      if (stayed.has(segment)) {
        layout.kept.push(segment.line);
        kept.add(segment.line);
        continue;
      }
      const above = n > 0 ? segment.line.baseline - baselineOfRow(rows[n - 1]) : Infinity;
      const below = n < rows.length - 1 ? baselineOfRow(rows[n + 1]) - segment.line.baseline : Infinity;
      const up = clamp(above - size * 0.25, size * 0.76, size);
      const down = clamp(below - size * 0.76, size * 0.22, size * 0.33);
      const side = Math.max(1.5, size * 0.18);
      const before = printedRow[index - 1];
      const after = printedRow[index + 1];
      // The padding stops short of a neighbour that stays.
      const x0 = before && stayed.has(before) ? Math.max(segment.line.x - side, endOf(before) + 0.3) : segment.line.x - side;
      const x1 = after && stayed.has(after) ? Math.min(endOf(segment) + side, after.line.x - 0.3) : endOf(segment) + side;
      layout.covers.push({ x: x0, y: segment.line.baseline - up, width: x1 - x0, height: up + down });
    }
  }
  const result = blocks.map((block): [string, Layout] => [block.id, layouts.get(block)!]);
  if (set.length > 1) {
    // Words set where another's room was have to take those words out as well, or the two are set over each other.
    const covers = [...layouts.values()].flatMap((layout) => layout.covers);
    const lying = lyingUnder(page, rows, set.map((line) => line.row), covers, kept);
    if (lying.length) {
      // In a picture's words the printed lines under new words are painted out where they are.
      if (blocks.some((block) => block.ocr)) result[0][1].over = [...(result[0][1].over ?? []), ...lying];
      else result[0][1].covers.push(...lying);
    }
  }
  return result;
}

/**
 * Printed words of a paragraph that new lines were set across, and that are
 * not kept as they were: new words that take more lines are set down the page
 * through what follows, which then stands where the line after it was.
 */
function lyingUnder(page: PageState, rows: Row[], made: number[], covers: Rect[], kept: Set<TextLine>): Rect[] {
  const lying: Rect[] = [];
  for (const block of page.blocks) {
    if (block.isNew || block.ocr || !block.lines?.length) continue;
    for (const line of block.lines) {
      if (kept.has(line)) continue;
      if (rows.some((row, at) => made.includes(at) && row.some((segment) => segment.line === line))) continue;
      const size = printedSize(block);
      const top = line.baseline - size * 0.8;
      const bottom = line.baseline + size * 0.3;
      if (!covers.some((cover) => cover.y < bottom && cover.y + cover.height > top && cover.x < line.x + line.width && cover.x + cover.width > line.x)) continue;
      lying.push(...coverOfLine(block, line, size));
    }
  }
  return lying;
}

/** Where a printed line of the PDF's own text was, a little past its letters, stopping short of the lines beside it. */
function coverOfLine(block: TextBlock, line: TextLine, size: number): Rect[] {
  const lines = block.lines ?? [];
  const index = lines.indexOf(line);
  const before = lines[index - 1];
  const after = lines[index + 1];
  const pitch = Math.abs(
    (before && before.baseline < line.baseline ? line.baseline - before.baseline : after && after.baseline > line.baseline ? after.baseline - line.baseline : 0) ||
      block.fontSize * (block.lineHeight || 1.2),
  );
  const up = clamp(pitch - size * 0.25, size * 0.76, size);
  const down = clamp(pitch - size * 0.76, size * 0.22, size * 0.33);
  const side = Math.max(1.5, size * 0.18);
  const top = line.baseline - (line.top === undefined ? up : Math.max(up, line.baseline - line.top));
  const bottom = line.baseline + (line.top === undefined || line.height === undefined ? down : Math.max(down, line.top + line.height - line.baseline));
  return [{ x: line.x - side, y: top, width: line.width + side * 2, height: bottom - top }];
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
    let word = 0;
    const place = () => {
      if (!current) return;
      lines.push({ text: current, x, baseline, width: measure(current), word });
      word += current.match(/\S+/g)!.length;
      pen = x + measure(current);
    };
    for (const token of tokensOf(text)) {
      const longer = current ? current + token.space + token.text : token.text;
      if ((token.breaks > 0 || x + measure(longer) > right + size * 0.35) && (current || x > head.x + 0.5)) {
        place();
        baseline += block.fontSize * block.lineHeight;
        x = head.x;
        current = token.text;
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

  // A row that now takes more lines runs on down the page: the block's own lines below it, and what follows under it, make way.
  const last = Math.max(...set.map((lines) => lines[lines.length - 1]?.baseline ?? head.baseline));
  const room: Rect[] = [];
  if (last > head.baseline + size * 0.5) {
    const rowBlocks = new Set(row);
    const covered = new Set<TextLine>();
    for (const block of row) for (const line of block.lines ?? []) covered.add(line);
    for (const block of page.blocks) {
      if (block.isNew || !block.lines?.length) continue;
      // Below the row in the same block, or anything under where the row now runs, level with the row's column.
      const own = rowBlocks.has(block);
      for (const line of block.lines) {
        if (covered.has(line) || line.baseline <= head.baseline + size * 0.5) continue;
        if (!own && (line.x >= end + size * 0.5 || line.x + line.width <= head.x - size * 0.5)) continue;
        room.push(...coverOfLine(block, line, size));
      }
    }
  }

  return row.map((block, index): [string, Layout] => {
    const printed = block.lines![0];
    const lines = set[index];
    const stayed = !block.edited && lines.length === 1 && Math.abs(lines[0].x - printed.x) < 0.5 && lines[0].baseline === printed.baseline;
    // Lines kept as printed are set so, where the page has moved down since.
    if (stayed) return [block.id, { lines: [], set: lines.map(setLineOf), kept: [printed], covers: index === 0 ? room : [], ...(index === 0 && room.length ? { wide: true } : {}) }];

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
    if (index === 0) covers.push(...room);
    return [block.id, { lines, kept: [], covers, ...(index === 0 && room.length ? { wide: true } : {}) }];
  });
}

/** Where everything `retypedBlocks` names goes. */
/** A block's lines as they are set: `set` where it has them, or the lines to type. */
/**
 * A block read from a picture whose words are set again in the face and size
 * it was printed in, where the rest of the block's words are set so too: the
 * block as it was printed. Any other block is returned as it is.
 */
export function asOwnLines(block: TextBlock): TextBlock {
  const was = block.original;
  if (!block.ocr || block.isNew || block.asPrinted !== undefined || !was || !setAsPrinted(block)) return block;
  return { ...block, ...was };
}

export function setLinesOf(layout: Layout | undefined): SetLine[] {
  if (!layout) return [];
  if (layout.set) return layout.set;
  return layout.lines.map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width, ...(line.size === undefined ? {} : { size: line.size }) }));
}

/** A block's printed lines as they were printed, wherever the page has moved since: its own bounds, as printed. */
export function printedBounds(block: TextBlock): TextBlock {
  const printed = block.original;
  const own = block.lines?.length ? block.lines : block.printed ?? [];
  if (!block.ocr || block.isNew || !own.length) return block;
  const size = printed?.fontSize ?? block.fontSize;
  const lines = own;
  const slope = Math.tan(((block.angle ?? 0) * Math.PI) / 180);
  const x = Math.min(...lines.map((line) => line.x));
  const y = Math.min(...lines.map((line) => line.baseline + slope * (line.x - x))) - size * 0.95;
  const end = Math.max(...lines.map((line) => line.baseline + slope * (line.x + line.width - x))) + size * 0.3;
  return {
    ...block,
    x,
    y,
    width: Math.max(...lines.map((line) => line.x + line.width)) - x,
    height: Math.max(4, end - y),
  };
}

/** A block as it is set: in the letters it is drawn with, and where it now stands. */
function settledBlock(block: TextBlock, page: PageState): TextBlock {
  let next = seatedBounds(heldToWords(trimmedToWords(block), page));
  // A block read from a picture knows where its printed words are before anything has moved its box from them.
  if (next.ocr && !next.isNew && !next.printed && next.lines?.length) next = { ...next, printed: next.lines };
  if (block.displaySize !== undefined) next = { ...next, fontSize: block.displaySize };
  return reseatedBlock(next);
}

/** The page with every block as it is set, so that screen and exports agree. */
export function settledPage(page: PageState): PageState {
  const blocks = page.blocks.map((block) => settledBlock(block, page));
  return blocks.some((block, index) => block !== page.blocks[index]) ? { ...page, blocks } : page;
}

/**
 * The block as its words were printed, where the page has moved down by
 * `shifts`. A block whose words moved as they were printed keeps them so: its
 * lines are already where they now stand.
 */
function keptAsPrinted(block: TextBlock, shifts: Shift[]): Layout {
  if (block.asPrinted !== undefined) {
    const lines = block.lines ?? [];
    return {
      lines: lines.map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width })),
      kept: [],
      covers: [],
      moved: lines,
      took: [{ x: block.asPrinted.x, y: block.asPrinted.y, width: block.asPrinted.width, height: block.asPrinted.height }],
      asPrinted: block.asPrinted.y,
    };
  }
  const lines = (block.lines ?? []).map((line) => printedLineAt(block, line, shifts));
  return { lines: lines.map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width })), kept: [], covers: [] };
}

/**
 * The words a paragraph read from a picture has run on into. A paragraph that
 * now takes more lines than it was printed in sets them over what stands
 * under it: the block there is set again as printed, from where the line
 * before it ends, and what follows it moves down in turn. Text set over a
 * picture's printed words is drawn, not painted out, so the room the block
 * below took before it moved is given in `took`.
 */
function pictureOverrun(
  page: PageState,
  flows: Row[][],
  given: Map<string, Layout>,
): { layouts: Array<{ id: string; layout: Layout }>; moved: TextBlock[] } {
  const layouts: Array<{ id: string; layout: Layout }> = [];
  const done = new Map<string, Layout>();
  const moved: TextBlock[] = [];
  const ends = flows.flatMap((rows) => {
    if (rows.length > 1) {
      const blocks = [...new Set(rows.flat().map((segment) => segment.block))];
      return blocks.some((block) => block.ocr) ? blocks : [];
    }
    const block = rows[0]?.map((segment) => segment.block)[0];
    return block?.ocr && block.edited ? [block] : [];
  });
  for (const block of ends) {
    if (moved.includes(block)) continue;
    const layout = given.get(block.id);
    const printed = block.lines ?? [];
    if (!layout || layout.kept.length || !printed.length || block.align !== "left" || block.angle) continue;
    const own = block.original?.fontSize ?? block.fontSize;
    const first = printed[0];
    const last = printed[printed.length - 1];
    const x0 = Math.min(...printed.map((line) => line.x));
    const x1 = Math.max(...printed.map((line) => line.x + line.width), block.column ?? 0);
    const beside = Math.max(own * 0.4, 1);
    const added = layout.lines.filter((line) => line.baseline > last.baseline + own * 0.3);
    if (!added.length) continue;
    const addedBottom = Math.max(...added.map((line) => line.baseline)) + own * 0.25;
    const addedLeft = Math.min(...added.map((line) => line.x));
    const addedRight = Math.max(...added.map((line) => line.x + line.width));
    // A block beside the paragraph is in its way: it keeps the room it is printed in.
    const besideIt = page.blocks.some((other) => {
      if (other === block || other.isNew || !other.text.trim()) return false;
      const size = other.original?.fontSize ?? other.fontSize;
      const top = other.y + (other.lines?.length ? 0 : size * 0.2);
      const bottom = other.lines?.length ? Math.max(...other.lines.map((line) => line.baseline + size * 0.3)) : other.y + other.height;
      const left = other.lines?.length ? Math.min(...other.lines.map((line) => line.x)) : other.x;
      const right = other.lines?.length ? Math.max(...other.lines.map((line) => line.x + line.width)) : other.x + other.width;
      return right > x0 + beside && left < x1 - beside && bottom > first.baseline - own * 0.9 && top < addedBottom;
    });
    if (besideIt) continue;
    const layoutOf = (id: string) => done.get(id) ?? (id === block.id ? layout : given.get(id));
    const printedLinesOf = (other: TextBlock): TextLine[] => (layoutOf(other.id)?.joined !== undefined ? (other.lines ?? []).slice(layoutOf(other.id)!.joined) : other.lines ?? []);
    /** A printed line of a block of the picture that a line set at `level`, across `edge`, runs over. */
    const hitAt = (level: number, edge: number) => {
      for (const other of page.blocks) {
        if (other === block || other.isNew || !other.ocr || !other.lines?.length) continue;
        const set = layoutOf(other.id)?.lines ?? [];
        const line = set.find((each) => {
          const size = other.original?.fontSize ?? other.fontSize;
          return level > each.baseline - size * 0.78 && level < each.baseline + size * 0.3 && each.x < edge - 1 && each.x + each.width > x0 + 1;
        });
        if (line) return { other, line };
      }
      return null;
    };
    const keep = (id: string, next: Layout) => {
      if (done.has(id)) layouts.splice(layouts.findIndex((each) => each.id === id), 1, { id, layout: next });
      else layouts.push({ id, layout: next });
      done.set(id, next);
    };

    // The words below that the new lines run over: taken in, or moved down.
    let edge = x1;
    const taken: Array<{ other: TextBlock; line: TextLine }> = [];
    let level = last.baseline;
    for (const line of added) {
      level = line.baseline;
      const hit = hitAt(level, edge);
      if (!hit) continue;
      const { other, line: under } = hit;
      const lines = (other.lines ?? []).map((each) => ({ text: each.text, x: each.x, baseline: each.baseline, width: each.width }));
      const size = other.original?.fontSize ?? other.fontSize;
      const at = lines.findIndex((each) => Math.abs(each.baseline - under.baseline) < 0.01);
      if (at < 0) continue;
      if (at === 0 && !other.edited && other.align === "left" && !other.angle && !other.justified && !other.text.includes("\\n")) {
        // Taken in: its first line carries on where the new words end, and the lines after it keep their places.
        const head = lines[0];
        const width = layout.lines[printed.length + added.indexOf(line)]?.width ?? line.width;
        edge = Math.max(edge, head.x + head.width);
        taken.push({ other, line: head });
        keep(block.id, { ...layout, joined: printed.length + added.indexOf(line) });
        continue;
      }
      if (!moved.includes(other)) moved.push(other);
      const pitch = lines.length > 1 ? (lines[lines.length - 1].baseline - lines[0].baseline) / (lines.length - 1) : size * (other.lineHeight || 1.2);
      // Down past the new line, and a line's own pitch on, as they were printed under each other.
      const by = level + pitch - lines[at].baseline;
      if (by <= 0.01) continue;
      const now = done.get(other.id);
      const set = (now?.lines ?? lines).map((each) => (each.baseline >= lines[at].baseline - 0.01 ? { ...each, baseline: each.baseline + by } : each));
      const top = Math.min(...lines.map((each) => each.baseline - size * 0.95));
      const bottom = Math.max(...lines.map((each) => each.baseline + size * 0.3));
      const left = Math.min(...lines.map((each) => each.x)) - size * 0.2;
      const right = Math.max(...lines.map((each) => each.x + each.width)) + size * 0.2;
      keep(other.id, { ...(now ?? { kept: [], covers: [], moved: other.lines }), lines: set, took: [...(now?.took ?? []), { x: left, y: top, width: right - left, height: bottom - top }] });
      level = Math.max(...set.map((each) => each.baseline));
    }
    if (!taken.length) continue;

    // The paragraph is set again from where its column ends, its first line as it was printed, the words below running on from it.
    const start = first.x;
    const pitch = printed.length > 1 ? (last.baseline - first.baseline) / (printed.length - 1) : block.fontSize * (block.lineHeight || 1.2);
    const words = [block.text.trim(), ...taken.map(({ other }) => other.text.trim())].join(" ");
    const box: TextBlock = { ...block, x: start, width: Math.max(4, x1 - start), column: undefined };
    const within = { ...page, blocks: page.blocks.map((each) => (each === block ? { ...box, lines: printed } : each)) };
    let index = printed.length;
    let word = 0;
    const set: PlacedLine[] = [];
    const firstWords = first.text.trim();
    const all = block.text.trim();
    if (all.startsWith(firstWords)) {
      set.push({ text: first.text, x: first.x, baseline: first.baseline, width: first.width, word: 0 });
      word = firstWords.split(/\\s+/).length;
    } else index = 0;
    const rest = words.split(/\\s+/).slice(word).join(" ");
    for (const line of placeLines(box, within, rest, measureOf(block, layout), { ascent: 0, descent: 0 })) {
      const next = { ...line, x: start, width: Math.min(line.width, box.width), baseline: first.baseline + index * pitch, word: (line.word ?? 0) + word };
      index += 1;
      set.push(next);
    }
    const next: Layout = { ...layout, lines: set, joined: printed.length, took: [] };
    keep(block.id, next);
    for (const { other } of taken) {
      if (!moved.includes(other)) moved.push(other);
      const size = other.original?.fontSize ?? other.fontSize;
      const lines = other.lines ?? [];
      keep(other.id, { lines: [], set: lines.map(setLineOf), kept: [], covers: [], moved: lines, took: [{ x: Math.min(...lines.map((each) => each.x)) - size * 0.2, y: Math.min(...lines.map((each) => each.baseline)) - size * 0.95, width: Math.max(...lines.map((each) => each.x + each.width)) - Math.min(...lines.map((each) => each.x)) + size * 0.4, height: Math.max(...lines.map((each) => each.baseline)) + size * 0.3 - (Math.min(...lines.map((each) => each.baseline)) - size * 0.95) }] });
    }
    void printedLinesOf;
    void addedLeft;
    void addedRight;
  }
  return { layouts, moved };
}

/** How wide a block's text was set, letter for letter, from the lines already set for it. */
function measureOf(block: TextBlock, layout: Layout): (value: string) => number {
  const lines: Array<{ text: string; width: number }> = layout.lines;
  const width = lines.reduce((sum, line) => sum + line.width, 0);
  const length = lines.reduce((sum, line) => sum + line.text.length, 0);
  const per = length ? width / length : block.fontSize * 0.5;
  return (value) => value.length * per;
}

/** The block as its words were printed, on a page of the PDF's own text. */
export function movedBlock(block: TextBlock, layout: Layout): TextBlock {
  const lines = layout.moved;
  if (!lines?.length) return block;
  const size = block.original?.fontSize ?? block.fontSize;
  const top = Math.min(...lines.map((line) => line.baseline)) - size * 0.95;
  const bottom = Math.max(...lines.map((line) => line.baseline)) + size * 0.3;
  return { ...block, y: top, height: bottom - top };
}

/** A picture's block with its words set where they were printed: the block as it was, the lines of it kept as they stand, and how its words are measured. */
export type Kept = { block: TextBlock; lines: TextLine[]; setting: Omit<Setting, "measured"> };

export async function layoutRetyped(
  page: PageState,
  settingOf: (block: TextBlock) => Setting,
  shifts: Shift[] = NO_SHIFTS,
  /** Blocks of a picture whose words are set where they were printed, with the printed lines they keep, for the caller to set them so. */
  stood: Map<string, Kept> = new Map(),
): Promise<Map<string, Layout>> {
  const flows = changedFlows(page);
  const layouts = new Map(
    flows.flatMap((rows) =>
      rows.length > 1 ? flowParagraph(page, rows, settingOf) : flowRow(page, rows[0].map((segment) => segment.block), settingOf),
    ),
  );
  // A paragraph read from a picture that has run on into the words below it takes them in, as a PDF's own does.
  const picture = pictureOverrun(page, flows, layouts);
  for (const { id, layout } of picture.layouts) layouts.set(id, layout);
  for (const block of picture.moved) if (!layouts.has(block.id)) layouts.set(block.id, keptAsPrinted(block, shifts));
  // A changed paragraph that has run on into the words below it takes them in: they are set again as printed, from where it leaves off.
  const overrun = overrunOf(page, changedBlocks(page), changedFlows(page), shifts);
  for (const block of overrun) {
    if (layouts.has(block.id)) continue;
    const setting = settingOf(block);
    const lines = block.lines ?? [];
    if (!lines.length) continue;
    const printed = lines.map((line) => printedLineAt(block, line, shifts));
    const size = block.original?.fontSize ?? block.fontSize;
    const above = printed[0];
    const room = Math.max(1, ...lines.map((line) => line.x + line.width)) - Math.min(...lines.map((line) => line.x));
    const set = placeLines(block, { ...page, blocks: page.blocks.map((each) => (each === block ? { ...block, lines: printed } : each)) }, block.text, setting.measure, setting.metrics).map((line) => ({
      ...line,
      // Set from the first printed line, a line's pitch apart, as the page's own text is.
      baseline: above.baseline + (line.baseline - lines[0].baseline),
    }));
    layouts.set(block.id, { lines: set, set, kept: [], covers: [], moved: block.lines, ...(shifts.length ? { wideAt: shifts } : {}) });
  }
  for (const block of retypedBlocks(page)) {
    // Words read from a picture that could not stand on their printed lines are set afresh in their place, in the size
    // chosen for the block: in the room printed words have, each line as small as keeps it there. What was printed
    // there is taken off the page, whatever was printed in it.
    if (block.reset && block.ocr && !block.isNew && block.lines?.length) {
      const { set, setting } = afreshSetting(block, settingOf(block));
      const layout = layoutChanged(set, page, setting.text, setting.measure, setting.metrics, setting.styled);
      layout.covers = [...layout.covers, ...block.lines.map(printedLineCover(block))];
      const size = layout.lines.length ? Math.max(...layout.lines.map((line) => line.size ?? set.fontSize)) : set.fontSize;
      layouts.set(block.id, { ...layout, reset: true, size });
      continue;
    }
    const given = settingOf(block);
    // Text that no longer fits where it was printed is set smaller there.
    const grown = overrun.has(block);
    const held = grown ? block : heldToColumn(block, page);
    // Text set in a paragraph's own lines runs on past them, as printed text does.
    const wide = grown || (layouts.get(block.id)?.wide ?? false);
    const fitted = grown ? held : await fittedBlock(held, page, given);
    const smaller = fitted.fittedSize !== undefined;
    const { text, measure, metrics, styled } = smaller ? await Promise.resolve(given.measured!(fitted.fittedSize!)) : given;
    const set = smaller ? fitted : held;
    const taken = layouts.get(block.id);
    // Words of a picture's block below a paragraph's new lines are set where those lines have put them, as printed.
    const keptHere = block.ocr && taken?.took?.length && block.lines?.length && !block.edited ? taken.lines : undefined;
    // A picture's paragraph that has run into the words below it: its new words, then those as they were printed.
    const joined = block.ocr && taken?.joined !== undefined && block.lines?.length ? taken.joined : undefined;
    // Words of a picture set as printed, where the page has moved: their lines stand as they are.
    const standing = block.ocr && block.asPrinted !== undefined && block.lines?.length ? keptAsPrinted(block, NO_SHIFTS) : undefined;
    // A picture's words set where they were printed: the lines they may keep, as they were printed.
    const asKept = block.ocr && setAsPrinted(set) && block.lines?.length ? { ...set, lines: block.lines, column: held.column } : undefined;
    const layout = standing ?? (taken && taken.took !== undefined ? taken : keptHere ? { lines: keptHere, kept: [], covers: [] } : layoutChanged(set, page, text, measure, metrics, styled, wide || grown, asKept));
    if (keptHere) layout.lines = keptHere;
    if (joined !== undefined && block.lines) {
      const printed = block.lines;
      const own = printed[0].baseline;
      const set = layout.lines.filter((line) => line.baseline < own - 0.01);
      layout.lines = [
        ...set,
        ...printed.slice(joined).map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width })),
      ];
    }
    // Measured smaller to stay where they were printed, the lines are drawn in that size, not the block's.
    if (smaller && fitted.fittedSize !== undefined) {
      for (const line of layout.lines) if (line.size === undefined) line.size = fitted.fittedSize;
      layout.size = fitted.fittedSize;
    }
    // Words set afresh over a picture's printed words: all of what was printed there is taken off the page, and the
    // size they are set in is the size they are drawn and exported in.
    if (layout.reset && block.ocr && block.lines?.length) {
      layout.covers = [...layout.covers, ...block.lines.map(printedLineCover(block))];
      if (layout.size === undefined && layout.lines.length) layout.size = Math.max(...layout.lines.map((line) => line.size ?? block.fontSize));
    }
    layouts.set(block.id, layout);
    if (asKept && layout.stand !== undefined) {
      const setting = { text, measure, metrics, ...(styled ? { styled } : {}) };
      stood.set(block.id, { block: set, lines: layout.stand ? asKept.lines.slice(0, layout.stand) : [], setting });
    }
    const marks = marksFor(asKept ?? set, text, measure);
    if (marks && !standing) layout.lines = dressed(layout.lines, marks, measure, styled ?? (() => 0), asKept ?? set);
    // Printed bars and fills reach past what covers the letters.
    const size = block.original?.fontSize ?? block.fontSize;
    for (const line of block.lines ?? []) {
      if (layout.kept.includes(line) || keptHere || (smaller && block.ocr)) continue;
      for (const rule of line.rules ?? []) {
        layout.covers.push({
          x: rule.from - 0.5,
          y: line.baseline + rule.top * size - 0.5,
          width: rule.to - rule.from + 1,
          height: (rule.bottom - rule.top) * size + 1,
        });
      }
    }
  }
  return layouts;
}
