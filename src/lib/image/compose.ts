"use client";

/**
 * Redraw the changed text of a picture. Words that stay as they were keep
 * their own pixels, moved along if they have to be. New words are set in the
 * picture's own lettering where it has any in that style, and typeset in the
 * matched font where it doesn't. The editor's preview and every export share
 * this, so they agree.
 */
import type { DocumentFont } from "@/lib/fonts/document";
import { blockAtSize, fitOf, justify, keptRoom, piecesOf, placeLines, printedBounds, settledPage, textBox, type Kept, type Layout, type Rect } from "@/lib/fonts/layout";
import { loadLibraryFace } from "@/lib/fonts/library";
import { resolveFont, type ResolvedFont } from "@/lib/fonts/resolve";
import { normalizeHexColor } from "@/lib/format";
import type { PageState, TextBlock, TextLine } from "@/lib/types";
import { paintCovers, repairedBlocks } from "./cleanup";
import { dress, paintBars, undress, type Bar } from "./dress";
import { eraseRegions, type EraseRegion, type Rgb } from "./erase";
import { letteringFor, type Lettering } from "./lettering";
import type { Seated } from "./print";
import { asItsOwn, growthOf, makeRoom, movedOf, printedBlock, printedLinesOf, shiftAt, shiftOf, shiftedBlock, type Growth, type Shift } from "./reflow";

/** How far the words of a block read from a picture have been moved from where they were printed, along their line and down. */
export function movedBy(shifts: Shift[], block: TextBlock): { dx: number; dy: number } {
  const by = shiftOf(shifts, block);
  if (!by) return { dx: 0, dy: 0 };
  const slope = Math.tan(((block.angle ?? 0) * Math.PI) / 180);
  return { dx: block.ocr && !block.isNew ? -slope * by : 0, dy: by };
}

/** A stretch of a changed block, in page points. */
export type Placed = {
  text: string;
  /** Where the pen starts. */
  x: number;
  baseline: number;
  width: number;
  /** True for text still to be typeset; false where the picture's pixels show it. */
  typeset: boolean;
  /** Painted here in the picture's lettering, so only selectable text is still to add. */
  fresh?: boolean;
  /** Its own colour, where it differs from the block's. */
  color?: string;
  /** Its own weight and slant, where a picture's word differs from its block; and its own size. */
  style?: Seated & { size?: number };
  /** On a line left as it was printed. */
  printed?: boolean;
};

export type Composed = {
  resolved: ResolvedFont;
  placed: Placed[];
  /**
   * Set when new words are in the picture's own lettering: the characters it
   * didn't have, which were drawn to match.
   */
  drawn?: string[];
  /** Set when new words are typeset in the font the picture was found to use. */
  matched?: string;
  /** The size the words were set at, where they were shrunk to fit. */
  fontSize?: number;
  /** What on the picture moved to make room for these words, and where the block's own words went. */
  shifts?: Shift[];
  /** Set when the block's words were painted in the picture's own lettering, or in the font found for it: already on the picture, never to be drawn again. */
  lettered?: boolean;
};

/** A picture's block with its words moved, by `dx` along the line and `dy` down. */
export function nudged(block: TextBlock, dx: number, dy: number): TextBlock {
  if ((!dx && !dy) || !block.lines?.length) return block;
  const lines = block.lines.map((line) => ({ ...line, x: line.x + dx, baseline: line.baseline + dy }));
  return { ...block, x: block.x + dx, y: block.y + dy, lines };
}

/** The page with each picture's blocks drawn in the size they are drawn, and set accordingly. */
export function displayPage(page: PageState, composed: Map<string, Composed>): PageState {
  if (!page.blocks.some((block) => composed.get(block.id)?.fontSize !== undefined)) return page;
  return settledPage({
    ...page,
    blocks: page.blocks.map((block) => {
      const size = composed.get(block.id)?.fontSize;
      return size === undefined ? block : { ...block, displaySize: size };
    }),
  });
}

/** Canvas text doesn't wait for fonts, so load them before drawing. */
export async function loadFonts(resolved: ResolvedFont, text: string): Promise<void> {
  await Promise.all(
    resolved.faces.map(async (face) => {
      if (face.type === "library") await loadLibraryFace(face.family, face.weight, face.italic, text, face.scale);
      else if (face.type === "document") {
        await document.fonts.load(`${resolved.italic ? "italic " : ""}${resolved.weight} 40px "${face.font.cssName}"`, text);
      }
    }),
  );
}

export function canvasFont(resolved: ResolvedFont, size: number): string {
  return `${resolved.italic ? "italic " : ""}${resolved.weight} ${size}px ${resolved.css}`;
}

type Extent = { advance: number; left: number; right: number };
type Measure = (text: string, style?: Seated) => Extent;

/** Words of a block, in page points, in the face and size it was printed in. */
export function printedMeasure(block: TextBlock, resolved: ResolvedFont): (text: string) => number {
  const own = block.original?.fontSize ?? block.fontSize;
  const spacing = (block.original?.letterSpacing ?? block.letterSpacing ?? 0) * own;
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = canvasFont(resolved, 100);
  return (text) => (context.measureText(text).width * own) / 100 + spacing * [...text].length;
}

/** Measurements in page points for a block's font, size and letter spacing. */
function measurer(block: TextBlock, resolved: ResolvedFont): Measure {
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = canvasFont(resolved, 100);
  const unit = block.fontSize / 100;
  const spacing = (block.letterSpacing ?? 0) * block.fontSize;
  return (text) => {
    const metrics = context.measureText(text);
    const spaced = spacing * Math.max(0, [...text].length - 1);
    return {
      advance: metrics.width * unit + spaced,
      left: (metrics.actualBoundingBoxLeft ?? 0) * unit,
      right: (metrics.actualBoundingBoxRight ?? metrics.width) * unit + spaced,
    };
  };
}

const slopeOf = (block: TextBlock) => Math.tan(((block.angle ?? 0) * Math.PI) / 180);

/**
 * How far a block's size must come down for its redrawn capitals to fit the
 * ink height the line was read at. Block sizes are estimates — inherited
 * from a block's first line, or from a neighbour's match — and a face whose
 * capitals stand taller than the one it replaces overshoots them at the same
 * nominal size, spilling over the lines above and below. Never above 1: a
 * size that already fits, or a line whose height includes descenders the
 * capital measure lacks, is left alone.
 */
function heightFitOf(block: TextBlock, resolved: ResolvedFont): number {
  const line = block.lines?.[0];
  if (!line?.height) return 1;
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = canvasFont(resolved, 100);
  const metrics = context.measureText("H");
  const drawn =
    ((metrics.actualBoundingBoxAscent ?? 0) + (metrics.actualBoundingBoxDescent ?? 0)) *
    (block.fontSize / 100);
  if (drawn <= 0) return 1;
  return Math.min(1, line.height / drawn);
}

/**
 * Where the side of a frame or the end of a panel stops a block's lines growing:
 * the nearest column on each side where plain paper gives way, all at once, to
 * something that runs the whole height of the text and past it, as letters
 * don't. A wash of colour or a textured paper has no such edge.
 */
function limitsOf(context: CanvasRenderingContext2D, page: PageState, block: TextBlock): { left: number; right: number } {
  const limit = { left: 0, right: page.width };
  // Beside the lines as printed: this reads the untouched picture, where a
  // dragged block's words are not where the block now stands.
  const lines = printedLinesOf(block);
  if (!lines.length) return limit;
  const sx = context.canvas.width / page.width;
  const sy = context.canvas.height / page.height;
  const size = block.original?.fontSize ?? block.fontSize;
  const slope = slopeOf(block);
  const levels = lines.map((line) => line.baseline - slope * line.x);
  const top = (Math.min(...levels) - size * 1.1) * sy;
  const bottom = (Math.max(...levels) + size * 0.45) * sy;
  const lean = (slope * sy) / sx;
  const reach = Math.abs(lean) * context.canvas.width;
  const y0 = Math.max(0, Math.floor(top - reach));
  const height = Math.min(context.canvas.height, Math.ceil(bottom + reach)) - y0;
  if (height < 2) return limit;
  const { width, data } = context.getImageData(0, y0, context.canvas.width, height);
  const paper = rgb(block.background);
  const rows = Math.min(48, Math.max(8, Math.round(bottom - top)));
  const differs = (at: number, other: ArrayLike<number>, from: number) =>
    Math.abs(data[at] - other[from]) + Math.abs(data[at + 1] - other[from + 1]) + Math.abs(data[at + 2] - other[from + 2]) > 36;
  /** The share of a column, standing as the text does, where `test` holds. */
  const share = (x: number, test: (at: number) => boolean) => {
    let held = 0;
    let seen = 0;
    for (let i = 0; i < rows; i += 1) {
      const level = top + ((bottom - top) * i) / (rows - 1);
      const y = Math.round(level + lean * x) - y0;
      const column = Math.round(x - lean * (level - (top + bottom) / 2));
      if (y < 0 || y >= height || column < 0 || column >= width) continue;
      seen += 1;
      if (test((y * width + column) * 4)) held += 1;
    }
    return seen > rows / 2 ? held / seen : 0;
  };
  /** Whether an edge stands at `x`, coming from the side `back` points to. */
  const edge = (x: number, back: 1 | -1) =>
    share(x, (at) => differs(at, data, at + back * 12)) > 0.85 && share(x + back * 3, (at) => differs(at, paper, 0)) < 0.3;
  const gap = size * 0.4;
  // From where the words are printed, not from the block's box: a centred heading's box may be padded out with paper.
  const from = Math.min(...lines.map((line) => line.x));
  const to = Math.max(...lines.map((line) => line.x + line.width));
  for (let x = Math.ceil(to * sx) + 3; x < width; x += 1) {
    if (edge(x, -1)) {
      limit.right = x / sx - gap;
      break;
    }
  }
  for (let x = Math.floor(from * sx) - 3; x >= 0; x -= 1) {
    if (edge(x, 1)) {
      limit.left = (x + 1) / sx + gap;
      break;
    }
  }
  return limit;
}

/** Draw typeset text on a canvas whose units are page points. */
export function drawPlaced(context: CanvasRenderingContext2D, block: TextBlock, resolved: ResolvedFont, placed: Placed[]) {
  const spacing = (block.letterSpacing ?? 0) * 100;
  context.save();
  context.fillStyle = block.color;
  context.textBaseline = "alphabetic";
  for (const piece of placed) {
    if (!piece.typeset) continue;
    context.save();
    context.fillStyle = piece.color ?? block.color;
    context.translate(piece.x, piece.baseline);
    context.rotate(((block.angle ?? 0) * Math.PI) / 180);
    const size = piece.style?.size ?? block.fontSize;
    context.scale(size / 100, size / 100);
    context.font = canvasFont(resolved, 100);
    context.fontKerning = "normal";
    if (spacing === 0) {
      context.fillText(piece.text, 0, 0);
    } else {
      let cursor = 0;
      for (const char of piece.text) {
        context.fillText(char, cursor, 0);
        cursor += context.measureText(char).width + spacing;
      }
    }
    context.restore();
  }
  context.restore();
}

// ---------------------------------------------------------------------------
// Planning: what to take out, what to move and what to typeset.
// ---------------------------------------------------------------------------

type Word = { text: string; x: number; width: number; line: number; index: number; style?: Seated };
type Token = { text: string; old: Word | null; style?: Seated };
type Move = { word: Word; line: TextLine; dx: number; dy: number };
type Plan = {
  erase: EraseRegion[];
  moves: Move[];
  placed: Placed[];
  /** Printed lines that are not touched. */
  kept?: TextLine[];
};

/** A box in page points. */
type InkBox = { x: number; y: number; width: number; height: number };

/** A block whose new words are set afresh where its printed ones could not take them. */
export type Reset = {
  /** The new words, measured in the face they will be set in. */
  setting: { measure: (text: string) => number };
  /** How far below where it was printed the block's first line now stands. */
  by: number;
  /** The size the new words are set in, where they are set smaller to keep to their room. */
  size?: number;
};

function rgb(hex: string): Rgb {
  const value = normalizeHexColor(hex, "#000000").slice(1);
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

/**
 * What longer words may take of the picture: nothing that runs into the next
 * line of the block, or into anything printed beside it on the same rows.
 */
function roomBeside(page: PageState, block: TextBlock): { left: number; right: number } {
  const size = block.original?.fontSize ?? block.fontSize;
  const lines = block.lines ?? [];
  const top = block.y;
  const bottom = lines.length
    ? Math.max(...lines.map((line) => line.baseline)) + size * 0.25
    : block.y + block.height;
  let left = 0;
  let right = page.width;
  for (const other of page.blocks) {
    if (other === block || !other.text.trim() || !other.lines?.length) continue;
    const near = other.lines.filter(
      (line) => line.baseline + size * 0.25 > top && line.baseline - size * 0.8 < bottom,
    );
    for (const line of near) {
      if (line.x + line.width <= block.x + 1) left = Math.max(left, line.x + line.width + size * 0.3);
      if (line.x >= block.x + block.width - 1) right = Math.min(right, line.x - size * 0.3);
    }
  }
  return { left, right };
}

/** Whether the printed words can be reused: same words, set the same way. */
function asPrinted(block: TextBlock): boolean {
  const printed = block.original;
  return Boolean(
    printed &&
      !block.text.includes("\n") &&
      block.lines?.every((line) => line.words?.length) &&
      block.fontSize === printed.fontSize &&
      block.fontFamily === printed.fontFamily &&
      (block.fontName ?? "") === (printed.fontName ?? "") &&
      (block.docFont ?? "") === (printed.docFont ?? "") &&
      block.bold === printed.bold &&
      block.italic === printed.italic &&
      block.color === printed.color &&
      block.align === printed.align &&
      block.lineHeight === printed.lineHeight &&
      (block.letterSpacing ?? 0) === (printed.letterSpacing ?? 0),
  );
}

/** For each new word, the printed word it still is (longest common subsequence). */
function stillPrinted(before: Word[], after: string[]): Array<Word | null> {
  const table = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i][j] = before[i].text === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const kept = new Array<Word | null>(after.length).fill(null);
  for (let i = 0, j = 0; i < before.length && j < after.length; ) {
    if (before[i].text === after[j]) kept[j++] = before[i++];
    else if (table[i + 1][j] >= table[i][j + 1]) i += 1;
    else j += 1;
  }
  return kept;
}

/** The block's words, divided again where hyphens broke them across lines. */
function wordsOf(printed: Word[], text: string): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i + 1 < printed.length; i += 1) {
    const [head, tail] = [printed[i], printed[i + 1]];
    if (head.line === tail.line || !/[-‐‑]$/.test(head.text) || !/^[a-zà-ÿ]/.test(tail.text)) continue;
    const at = words.indexOf(head.text.slice(0, -1) + tail.text);
    if (at >= 0) words.splice(at, 1, head.text, tail.text);
  }
  return words;
}

/** The new words, shared out among the printed lines. */
function rowsOf(printed: Word[], lines: number, words: string[]): Token[][] {
  const kept = stillPrinted(printed, words);
  const rows: Token[][] = Array.from({ length: lines }, () => []);
  for (let j = 0; j < words.length; ) {
    const old = kept[j];
    if (old) {
      rows[old.line].push({ text: words[j], old });
      j += 1;
      continue;
    }
    // A stretch of new words takes over the lines of the ones it replaced.
    let end = j;
    while (end < words.length && !kept[end]) end += 1;
    const after = j > 0 ? kept[j - 1]!.index : -1;
    const before = end < words.length ? kept[end]!.index : printed.length;
    const gone = before - after - 1;
    for (let k = j; k < end; k += 1) {
      const source = gone > 0 ? printed[after + 1 + Math.floor(((k - j) * gone) / (end - j))] : (printed[after] ?? printed[before]);
      // A word that takes another's place takes its weight and slant.
      rows[source?.line ?? 0].push({ text: words[k], old: null, style: gone > 0 ? source?.style : undefined });
    }
    j = end;
  }
  return rows;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];

/**
 * Where the lines of a justified paragraph end, on the level or on a tilt, and
 * which printed lines were stretched to get there.
 */
function justifiedEdge(block: TextBlock, lines: TextLine[], tail: (word: string) => number) {
  const angle = ((block.angle ?? 0) * Math.PI) / 180;
  const [cos, sin, slope] = [Math.cos(angle), Math.sin(angle), Math.tan(angle)];
  /** How far along the reading direction a printed line runs. */
  const reach = (line: TextLine) => {
    const last = line.words![line.words!.length - 1];
    const to = last.x + last.width + tail(last.text) * cos;
    return to * cos + (line.baseline + slope * (to - line.x)) * sin;
  };
  const inner = lines.slice(0, -1);
  // With one printed line, the edge is the one its column was found to have.
  const column = block.column ?? block.x + block.width;
  const far = inner.length ? Math.max(...inner.map(reach)) : column * cos + (lines[0].baseline + slope * (column - lines[0].x)) * sin;
  return {
    full: inner.map((line) => far - reach(line) < block.fontSize * 0.3),
    endOf: (line: TextLine) => (far - (line.baseline - slope * line.x) * sin) * cos,
  };
}

/**
 * How a changed block that keeps its style is put back together. `styles` is
 * given when the picture's font is known: then words are placed as it would
 * place them, by their pens rather than by the edges of their ink.
 */
function replan(block: TextBlock, page: PageState, measure: Measure, wordSpace?: number, styles?: Seated[]): Plan {
  const lines = block.lines!;
  const size = block.fontSize;
  const slope = slopeOf(block);
  const exact = Boolean(styles);
  const printed: Word[] = [];
  lines.forEach((line, at) => {
    for (const word of line.words!) printed.push({ ...word, line: at, index: printed.length, style: styles?.[printed.length] });
  });

  /** Space a letter leaves beside its ink, on the side facing the neighbouring word. */
  const beside = (word: string, side: "before" | "after", style?: Seated) => {
    const letters = [...word];
    const extent = measure(side === "before" ? letters[0] : letters[letters.length - 1], style);
    return side === "before" ? -extent.left : extent.advance - extent.right;
  };
  /** What a word's pen passes over before its ink starts and after it ends, where that is known. */
  const lead = (token: { text: string; style?: Seated }) => (exact ? beside(token.text, "before", token.style) : 0);
  const tail = (token: { text: string; style?: Seated }) => (exact ? beside(token.text, "after", token.style) : 0);
  /** The pen starts a little before a letter's ink, more for some letters than others. */
  const bearing = (token: { text: string; style?: Seated } | undefined, side: "before" | "after") =>
    token ? beside(token.text, side, token.style) : 0;

  const edge =
    block.justified && block.align === "left" && (lines.length > 1 || block.column !== undefined)
      ? justifiedEdge(block, lines, (word) => (exact ? beside(word, "after") : 0))
      : null;
  /** Whether a printed line's spaces were stretched, and so can't be used again. */
  const full = (row: number) => Boolean(edge?.full[row]);
  const spaces = printed
    .slice(1)
    .flatMap((word, i) => (word.line === printed[i].line && !full(word.line) ? [word.x - printed[i].x - printed[i].width] : []))
    .filter((space) => space > 0);
  const space = (exact ? wordSpace : median(spaces)) ?? wordSpace ?? measure(" ").advance;
  // The printed space after one word or before the next, so layout is unchanged where the words are.
  const gap = (a: Token, b: Token, stretch = false) => {
    /** A printed gap between ink, allowing for different letters now facing each other. */
    const reused = (left: Word, right: Word) =>
      right.x -
      left.x -
      left.width +
      beside(a.text, "after", a.style) +
      beside(b.text, "before", b.style) -
      beside(left.text, "after", left.style) -
      beside(right.text, "before", right.style);
    const after = a.old && printed[a.old.index + 1];
    if (a.old && after && after.line === a.old.line && !full(a.old.line)) return reused(a.old, after);
    const before = b.old && printed[b.old.index - 1];
    if (b.old && before && before.line === b.old.line && !full(b.old.line)) return reused(before, b.old);
    // A stretched line shares its slack evenly from pen to pen, not from ink to ink.
    if (stretch) return bearing(a, "after") + (wordSpace ?? measure(" ").advance) + bearing(b, "before");
    return tail(a) + space + lead(b);
  };
  const inkWidth = (token: Token) => {
    if (token.old) return token.old.width;
    const extent = measure(token.text, token.style);
    return extent.left + extent.right;
  };

  const box = textBox(block, page);
  const lineAt = (row: number): TextLine =>
    lines[row] ?? {
      text: "",
      x: block.x,
      width: block.width,
      baseline: lines[lines.length - 1].baseline + (row - lines.length + 1) * size * block.lineHeight,
    };
  /** Where a row's ink starts and ends on the printed page. */
  const extent = (row: number) => {
    const words = lines[row]?.words;
    if (words) return { from: words[0].x, to: words[words.length - 1].x + words[words.length - 1].width };
    // A new line's ink starts under the last printed one's, not where its pen did.
    const from = block.align === "left" ? (lines[lines.length - 1].words?.[0].x ?? block.x) : block.x;
    return { from, to: block.x + block.width };
  };
  const untouched = (tokens: Token[], row: number) => {
    const words = lines[row]?.words;
    return Boolean(words && tokens.length === words.length && tokens.every((t, i) => t.old?.line === row && t.old.text === words[i].text));
  };
  /** Where the pen started a row on the printed page, and where it finished. */
  const pens = (row: number) => {
    const { from, to } = extent(row);
    const words = printed.filter((word) => word.line === (lines[row]?.words ? row : lines.length - 1));
    return { from: from - bearing(words[0], "before"), to: to + bearing(words[words.length - 1], "after") };
  };
  /** A row's words set in turn, against the edge the block keeps, or `stretch`ed to both. */
  const layout = (tokens: Token[], row: number, stretch = false) => {
    // New words next to each other are set as one, with the font's own spacing.
    const units: Token[] = [];
    for (const token of tokens) {
      const last = units[units.length - 1];
      const alike = last && JSON.stringify(last.style ?? {}) === JSON.stringify(token.style ?? {});
      if (!stretch && last && !last.old && !token.old && alike) {
        units[units.length - 1] = { text: `${last.text} ${token.text}`, old: null, style: token.style };
      } else units.push(token);
    }
    const widths = units.map(inkWidth);
    let gaps = units.slice(1).map((token, i) => gap(units[i], token, stretch));
    let total = widths.reduce((sum, width) => sum + width, 0) + gaps.reduce((sum, width) => sum + width, 0);
    const { from, to } = pens(row);
    const before = bearing(units[0], "before");
    // A justified edge was measured from the ink unless the print's face is known.
    const after = exact || !stretch ? bearing(units[units.length - 1], "after") : 0;
    if (stretch && gaps.length > 0) {
      const spread = (edge!.endOf(lineAt(row)) - after - (from + before) - total) / gaps.length;
      gaps = gaps.map((width) => width + spread);
      total += spread * gaps.length;
    }
    const start =
      before + (block.align === "right" ? to - before - total - after : block.align === "center" ? (from + to - before - total - after) / 2 : from);
    return { units, widths, gaps, total, start, after };
  };
  /** `spare` is how far past a justified edge the words may run, measuring being what it is. */
  const fits = (tokens: Token[], row: number, spare = size * 0.1) => {
    if (tokens.length === 0 || untouched(tokens, row)) return true;
    const { start, total, after } = layout(tokens, row);
    if (edge) return start + total + (exact ? after : 0) <= edge.endOf(lineAt(row)) + spare;
    // Where the print is seen to reach is room enough, whatever the box says.
    // It is judged from the ink: one letter's bearing shouldn't wrap a word.
    if (block.align === "left") {
      const from = exact ? start : extent(row).from;
      return from + total <= Math.max(box.x + box.width, pens(row).to) + 1;
    }
    return start >= box.x - 1 && start + total <= Math.max(box.x + box.width, pens(row).to) + 1;
  };

  const rows = rowsOf(printed, lines.length, wordsOf(printed, block.text));
  /** A printed line of a justified paragraph that stopped short on purpose. */
  const ended = (row: number) => row < lines.length - 1 && !full(row);
  for (let row = 0; row < rows.length && row < 500; row += 1) {
    // Justified text is filled again from where it changes: each line takes the words that fit.
    while (edge && !ended(row) && rows[row + 1]?.length) {
      const [next] = rows[row + 1];
      const last = rows[row][rows[row].length - 1];
      const brokenWord = last?.old && next.old && last.old.line !== next.old.line && /[-‐‑]$/.test(last.text);
      // A word only comes up with room to spare: a close call stays where it was.
      if (brokenWord || (untouched(rows[row], row) && next.old) || !fits([...rows[row], next], row, -size * 0.1)) break;
      rows[row].push(rows[row + 1].shift()!);
    }
    while (rows[row].length > 1 && !fits(rows[row], row)) {
      rows[row + 1] ??= [];
      rows[row + 1].unshift(rows[row].pop()!);
    }
  }

  const placed: Placed[] = [];
  const moves: Move[] = [];
  const stays = new Set<Word>();
  const kept: TextLine[] = [];
  const spans: Array<{ row: number; from: number; to: number }> = [];
  // A word this close to where it was printed isn't worth moving. A centred or
  // right-aligned line shows any leftover as a shift of all of it, so less so.
  const close = block.align === "left" ? Math.max(0.75, size * 0.05) : 0.3;

  rows.forEach((tokens, row) => {
    const line = lineAt(row);
    const level = (x: number, of: TextLine = line) => of.baseline + slope * (x - of.x);
    const followed = rows.slice(row + 1).some((each) => each.length > 0);
    const stretch = Boolean(edge) && !ended(row) && followed;
    // A full line with nothing after it any more is the last one, and is let go.
    if (untouched(tokens, row) && (followed || !full(row))) {
      kept.push(line);
      for (const token of tokens) stays.add(token.old!);
      for (const { text, old } of tokens) {
        placed.push({ text, x: old!.x, baseline: level(old!.x), width: old!.width, typeset: false, printed: true });
      }
      return;
    }
    if (tokens.length === 0) return;
    const { units, widths, gaps, total, start } = layout(tokens, row, stretch);
    let from = start;

    if (!stretch && units.length === 1 && !units[0].old) {
      // Nothing to keep, so set the line in one piece with the font's own spacing.
      const { text, style } = units[0];
      const { advance } = measure(text, style);
      const printedAt = pens(row);
      from =
        block.align === "right"
          ? printedAt.to - advance
          : block.align === "center"
            ? (printedAt.from + printedAt.to - advance) / 2
            : printedAt.from;
      placed.push({ text, x: from, baseline: level(from), width: advance, typeset: true, style });
    } else {
      let cursor = start;
      units.forEach((token, i) => {
        const { old } = token;
        if (old && old.line === row && Math.abs(cursor - old.x) <= close) {
          stays.add(old);
          placed.push({ text: token.text, x: old.x, baseline: level(old.x), width: old.width, typeset: false });
          // What follows is measured from where it really is. Where the spaces must
          // add up to the line, those still to come take up the difference.
          if (stretch) {
            for (let after = i; after < gaps.length; after += 1) gaps[after] += (cursor - old.x) / (gaps.length - i);
          }
          cursor = old.x;
        } else if (old) {
          moves.push({ word: old, line: lines[old.line], dx: cursor - old.x, dy: level(cursor) - level(old.x, lines[old.line]) });
          placed.push({ text: token.text, x: cursor, baseline: level(cursor), width: old.width, typeset: false });
        } else {
          const extent = measure(token.text, token.style);
          const x = cursor + extent.left;
          placed.push({ text: token.text, x, baseline: level(x), width: extent.advance, typeset: true, style: token.style });
        }
        cursor += widths[i] + (gaps[i] ?? 0);
      });
    }
    spans.push({ row, from, to: from + total });
  });

  const erase = erasing(block, stays);
  // Dot leaders give way where a longer line now reaches into them.
  for (const span of spans) {
    const line = lines[span.row];
    if (!line?.leader) continue;
    const [first, last] = line.leader;
    const before = extent(span.row);
    const reach = size * 0.3;
    const cover = (from: number, to: number) => erase.push({ ...region(block, line, from, to, 0, 0), dotted: true });
    if (span.to > before.to && span.to + reach > first && first >= before.to - 1) cover(first - 1, Math.min(last + 1, span.to + reach));
    if (span.from < before.from && span.from - reach < last && last <= before.from + 1) cover(Math.max(first - 1, span.from - reach), last + 1);
  }
  return { erase, moves, placed, kept };
}

/** The box around part of a printed line, from `from` to `to` along it. */
function region(block: TextBlock, line: TextLine, from: number, to: number, padLeft: number, padRight: number): EraseRegion {
  const size = block.original?.fontSize ?? block.fontSize;
  const pad = Math.max(0.75, size * 0.14);
  const slope = slopeOf(block);
  const ascent = line.top === undefined ? size * 0.95 : line.baseline - line.top;
  const descent = (line.height ?? size * 1.25) - ascent;
  const levels = [from, to].map((x) => line.baseline + slope * (x - line.x));
  let top = Math.min(...levels) - ascent - pad;
  let bottom = Math.max(...levels) + descent + pad;
  // In tightly set text the padding would clip the letters of the next line.
  for (const other of slope === 0 ? (block.lines ?? []) : []) {
    if (other.top === undefined || other.height === undefined) continue;
    if (other.baseline < line.baseline) top = Math.max(top, Math.min(other.top + other.height + 0.5, line.baseline - ascent));
    if (other.baseline > line.baseline)
      bottom = Math.min(bottom, Math.max(other.top - 0.5, line.baseline + Math.max(size * 0.15, descent * 0.55)));
  }
  return {
    x: from - padLeft,
    y: top,
    width: to - from + padLeft + padRight,
    height: bottom - top,
    ink: rgb(block.original?.color ?? block.color),
    paper: rgb(block.background),
  };
}

/** Everything printed in the block, apart from the words that stay where they are. */
function erasing(block: TextBlock, stays: Set<{ x: number; line: number }>): EraseRegion[] {
  const size = block.original?.fontSize ?? block.fontSize;
  const pad = Math.max(0.75, size * 0.14);
  const slope = slopeOf(block);
  // What was printed is taken out where it was printed, even where the block has since been moved.
  const lines: TextLine[] = block.printed?.length ? block.printed : (block.lines ?? [{ text: "", x: block.x, width: block.width, baseline: block.y + size }]);
  const staying = new Set([...stays].map((word) => `${word.line}:${word.x}`));
  return lines.flatMap((line, row) => {
    const words = line.words?.length ? line.words : [{ text: line.text, x: line.x, width: line.width }];
    const regions: EraseRegion[] = [];
    for (let i = 0; i < words.length; i += 1) {
      if (staying.has(`${row}:${words[i].x}`)) continue;
      // One box over neighbouring words, so none of their ink is blended in.
      let end = i;
      while (slope === 0 && end + 1 < words.length && !staying.has(`${row}:${words[end + 1].x}`)) end += 1;
      const from = words[i].x;
      const to = words[end].x + words[end].width;
      // Padding stops short of a neighbour that stays.
      const before = words[i - 1];
      const after = words[end + 1];
      const left = before && staying.has(`${row}:${before.x}`) ? Math.min(pad, Math.max(0, from - before.x - before.width) / 2) : pad;
      const right = after && staying.has(`${row}:${after.x}`) ? Math.min(pad, Math.max(0, after.x - to) / 2) : pad;
      regions.push(region(block, line, from, to, left, right));
      i = end;
    }
    return regions;
  });
}

/** A block's lines as they stand: what a block whose words are set as printed further down has. */
function standingLayout(block: TextBlock): Layout {
  const lines = block.lines ?? [];
  return {
    lines: lines.map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width })),
    kept: [],
    covers: [],
    moved: lines,
    took: block.asPrinted ? [{ x: block.asPrinted.x, y: block.asPrinted.y, width: block.asPrinted.width, height: block.asPrinted.height }] : [],
    asPrinted: block.asPrinted?.y ?? block.y,
  };
}

/**
 * A block read from a picture with its lines set elsewhere, by the caller: as
 * a paragraph that has run on into the words below it is set, or those words
 * as printed further down. `block` is where it now stands.
 */
function laidPlan(block: TextBlock, layout: Layout, measure: Measure, wordSpace?: number, styles?: Seated[]): Plan {
  const lines = layout.lines;
  const slope = slopeOf(block);
  const origin = lines[0]?.x ?? block.x;
  // Words set as printed keep their own ink.
  const printed = layout.asPrinted !== undefined;
  // Lines the layout keeps as printed keep their ink here too: the paint-out
  // before composing already spares them, and taking them out here instead
  // left them erased with nothing setting them again, since a kept line is
  // in no layout line to be placed. A dragged block's kept lines go with
  // the drag, so there they are set again like the rest.
  const rows = block.printed?.length ? block.printed : (block.lines ?? []);
  const stays = new Set<{ x: number; line: number }>();
  const keptLines: TextLine[] = [];
  if (!movedOf(block)) {
    for (const line of layout.kept ?? []) {
      const row = rows.findIndex(
        (each) => each === line || (each.baseline === line.baseline && each.x === line.x && each.text === line.text),
      );
      if (row < 0) continue;
      keptLines.push(block.lines?.[row] ?? rows[row]);
      const words = rows[row].words?.length ? rows[row].words : [{ x: rows[row].x, width: rows[row].width }];
      words.forEach((word) => stays.add({ x: word.x, line: row }));
    }
  }
  // A picture line set where it was printed is placed word by word at the
  // printed words' own places. Set as one piece, the line is repainted by
  // advancing each word by the last word's measured width, so a word the
  // measure gets wrong lands on its neighbour, and every word on the line
  // is redrawn whether it changed or not. Here each word goes back where it
  // was printed, and only a new word takes new room, pushing what follows
  // by just the difference between it and the word it stands in for.
  const claimed = new Set<number>();
  const wordPieces = (line: Layout["lines"][number]): Placed[] | null => {
    if (!block.ocr || movedOf(block) || line.spread) return null;
    const tokens = line.text.split(/\s+/).filter(Boolean);
    if (tokens.length < 2) return null;
    const row = rows.findIndex(
      (each, at) => !claimed.has(at) && Math.abs(each.baseline - line.baseline) < 0.6 && Math.abs(each.x - line.x) <= 1,
    );
    if (row < 0 || !rows[row].words?.length) return null;
    claimed.add(row);
    const printedWords = rows[row].words!;
    const matched = stillPrinted(
      printedWords.map((word, i) => ({ ...word, line: row, index: i })),
      tokens,
    );
    const matchedIdx = new Set(matched.flatMap((word) => (word ? [word.index] : [])));
    const space = wordSpace ?? measure(" ").advance;
    const pieces: Placed[] = [];
    let endInk = 0;
    let lastPrinted = -1;
    let placedAny = false;
    const gapTo = (next: number) => {
      const before = lastPrinted >= 0 ? printedWords[lastPrinted] : undefined;
      const after = printedWords[next];
      return before && after && next > lastPrinted ? after.x - (before.x + before.width) : space;
    };
    for (const [at, token] of tokens.entries()) {
      const old = matched[at];
      const extent = measure(token);
      let inkX: number;
      let width: number;
      if (old) {
        const printedWord = printedWords[old.index];
        inkX = placedAny ? endInk + gapTo(old.index) : printedWord.x;
        width = printedWord.width;
        endInk = inkX + printedWord.width;
        lastPrinted = old.index;
      } else {
        // The printed word this new one stands in the place of, if any.
        const found = printedWords.findIndex((_, i) => i > lastPrinted && !matchedIdx.has(i));
        const slot = found >= 0 ? found : undefined;
        inkX = placedAny ? endInk + gapTo(slot ?? printedWords.length) : slot !== undefined ? printedWords[slot].x : rows[row].x;
        width = extent.advance;
        endInk = inkX + extent.left + extent.right;
        if (slot !== undefined) lastPrinted = slot;
      }
      const x = inkX + extent.left;
      pieces.push({
        text: token,
        x,
        baseline: line.baseline + slope * (x - origin),
        width,
        typeset: true,
        ...((line.size ?? layout.size) !== undefined && (line.size ?? layout.size) !== block.fontSize
          ? { style: { size: line.size ?? layout.size } }
          : {}),
        ...(printed ? { printed: true } : {}),
      });
      placedAny = true;
    }
    return pieces.length === tokens.length ? pieces : null;
  };
  return {
    erase: erasing(block, stays),
    moves: [],
    placed: lines.flatMap((line): Placed[] => {
      const words = wordPieces(line);
      if (words) return words;
      return (line.spread ? piecesOf(line, () => 0) : [{ text: line.text, x: line.x, width: line.width }]).map((piece) => ({
        text: piece.text,
        x: piece.x,
        baseline: line.baseline + slope * (piece.x - origin),
        width: line.spread ? measure(piece.text).advance : line.width,
        // Words set in the picture's own lettering are painted on below, not here.
        typeset: true,
        ...((line.size ?? layout.size) !== undefined && (line.size ?? layout.size) !== block.fontSize
          ? { style: { size: line.size ?? layout.size } }
          : {}),
        ...(printed ? { printed: true } : {}),
      }));
    }),
    ...(printed ? { kept: block.lines ?? [] } : keptLines.length ? { kept: keptLines } : {}),
  };
}

/** A restyled block is taken out whole and typeset afresh. */
function reset(block: TextBlock, page: PageState, measure: Measure): Plan {
  const value = block.text.trim();
  const lines = value
    ? placeLines(block, page, value, (text) => measure(text).advance, { ascent: 0.9, descent: 0.23 })
    : [];
  const slope = slopeOf(block);
  const origin = block.lines?.[0]?.x ?? block.x;
  return {
    // Set afresh where printed words were, a name takes its own line and the free space beside it.
    erase: block.reset && block.ocr ? erasing(block, new Set()).map((region) => widened(region, keptRoom(block, page))) : erasing(block, new Set()),
    moves: [],
    placed: justify(block, page, lines).flatMap((line) =>
      (line.spread ? piecesOf(line, (text) => measure(text).advance) : [line]).map((piece) => ({
        text: piece.text,
        x: piece.x,
        baseline: line.baseline + slope * (piece.x - origin),
        width: line.spread ? measure(piece.text).advance : line.width,
        typeset: true,
      })),
    ),
  };
}

// ---------------------------------------------------------------------------
// Painting.
// ---------------------------------------------------------------------------

/** `region`, taken in from `left` to `right` too, where that is wider. */
function widened(region: EraseRegion, room: { left: number; right: number }): EraseRegion {
  const left = Math.min(region.x, room.left - 2);
  const right = Math.max(region.x + region.width, room.right + 2);
  return { ...region, x: left, width: right - left };
}

/** Ignore differences this small between a word and its background: grain. */
const GRAIN = 14;

/** A lettering's measurements in page points, rather than picture pixels. */
function inPoints(lettering: Lettering, sx: number): Measure {
  return (text, style) => {
    const { advance, left, right } = lettering.measure(text, style);
    return { advance: advance / sx, left: left / sx, right: right / sx };
  };
}

/** Text added to a picture, placed where the editor would type it. */
function added(block: TextBlock, page: PageState, resolved: ResolvedFont, measure: Measure): Plan {
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = canvasFont(resolved, 100);
  const probe = context.measureText("Hg");
  const metrics = {
    ascent: (probe.fontBoundingBoxAscent ?? 90) / 100,
    descent: (probe.fontBoundingBoxDescent ?? 23) / 100,
  };
  const lines = placeLines(block, page, block.text.trim(), (text) => measure(text).advance, metrics);
  return { erase: [], moves: [], placed: lines.map((line) => ({ ...line, typeset: true })) };
}

/**
 * Apply every changed block to a canvas holding the picture it was read from,
 * at any resolution. With `typeset` off, text to be typeset is left for the
 * caller to draw and only the picture itself is changed. The canvas must hold
 * the picture as it was; `picture` identifies it between calls. `covers` are
 * painted out for text the caller retypes, and `grown` says which of that text
 * now takes more or fewer lines, so that room is made for it.
 */
/** The block's words, divided again where hyphens broke them across lines. */
function wordsOfText(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/**
 * The words of a picture's own text that are set as they were printed further
 * down: `moves` is where the page has moved them, and `was` is the page before
 * it did. Each is returned where it now stands, as printed, for the picture to
 * be drawn from.
 */
export function standingAsPrinted(page: PageState, moves: Shift[], before: PageState): PageState {
  if (!moves.length || !page.blocks.some((block) => block.ocr && !block.isNew)) return page;
  let changed = false;
  const blocks = page.blocks.map((block, index) => {
    const printed = before.blocks[index];
    const was = printed?.asPrinted;
    if (!printed || printed.id !== block.id || block.isNew || !block.ocr || !was) return block;
    const by = shiftOf(moves, printedBlock(printed));
    if (!by || !printed.lines?.length) return block;
    changed = true;
    return {
      ...asItsOwn(shiftedBlock(moves, printed)),
      asPrinted: was,
      y: was.y + by,
      lines: printed.lines.map((line) => ({ ...line, baseline: line.baseline + by, ...(line.top === undefined ? {} : { top: line.top + by }) })),
    };
  });
  return changed ? { ...page, blocks } : page;
}


/** The words of a text, as they are compared with printed words. */
function saidOf(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/**
 * A picture's block with its words set where they were printed. The printed
 * lines in `kept` stand as they are printed. Where some stand, the words are
 * set from the first of the others, as the page sets a line; where none do,
 * the picture's own letters are taken out word by word and every word is set
 * in its place, measured in the block's own face as the editor measured it.
 */
function standingPlan(block: TextBlock, kept: Kept, said: string[]): Plan {
  const own = block.lines ?? [];
  const whole = { ...block, lines: own, ...block.original! };
  const measured = printedMeasure(whole, resolveFont(whole, block.originalText, []));
  const plain: Measure = (text) => ({ advance: measured(text), left: 0, right: measured(text) });
  const words = said.length ? said : saidOf(kept.setting.text);
  const exact = kept.setting.styled;
  void exact;
  // Words changed inside the kept lines are set over all the block's lines,
  // where they were printed: standing them as printed would leave the
  // change undrawn, and setting the block afresh would move it.
  const printedWords = own.flatMap((line) => line.text.split(/\s+/).filter(Boolean));
  const changed = words.join(" ") !== printedWords.join(" ");
  const rest = changed ? own : own.slice(kept.lines.length);
  if (!rest.length) return { erase: [], moves: [], placed: [], kept: own };
  const plan = replan({ ...whole, lines: rest }, { id: "", sourcePageIndex: null, width: 0, height: 0, background: block.background, blocks: [] }, plain);
  if (changed) return plan;
  // What stood where the words go is taken out word by word, and nothing printed beside it.
  for (const region of plan.erase) region.inkOnly = rest.flatMap((line) => wordBoxes(block, line));
  return kept.lines.length ? { ...plan, kept: own.slice(0, kept.lines.length) } : plan;
}

/** The boxes of a printed line's words, in page points, where their letters are taken out of the picture. */
function wordBoxes(block: TextBlock, line: TextLine): Array<{ x: number; y: number; width: number; height: number }> {
  const own = block.original?.fontSize ?? block.fontSize;
  const ascent = line.top === undefined ? own * 0.95 : line.baseline - line.top;
  const descent = (line.height ?? own * 1.25) - ascent;
  const top = line.baseline - ascent;
  const height = ascent + descent;
  const words = line.words?.length ? line.words : [{ x: line.x, width: line.width }];
  const slope = Math.tan(((block.angle ?? 0) * Math.PI) / 180);
  return words.map((word) => ({ x: word.x, y: top + slope * (word.x - line.x), width: word.width, height }));
}

export async function composePicture(
  context: CanvasRenderingContext2D,
  printedPage: PageState,
  fonts: DocumentFont[],
  {
    typeset = true,
    picture = context.canvas,
    letters: untouched,
    covers = [],
    grown = [],
    made = [],
    room = true,
    keep = false,
    laid,
    kept,
    bare = [],
    resets,
  }: {
    typeset?: boolean;
    picture?: object;
    covers?: Array<Rect & { color: string }>;
    grown?: Growth[];
    /** Words already moved to make room: where they were printed, and how far they had moved. `from` is where a block set as printed was printed. */
    made?: Array<{ block: TextBlock; lines: TextLine[]; at: Shift[]; from?: Rect }>;
    room?: boolean;
    keep?: boolean;
    /** Where the caller has set the lines of a block read from a picture, in place of what it would set itself. */
    laid?: Map<string, Layout>;
    /** Picture blocks whose words are set where they were printed, and the printed lines they keep as they stand. */
    kept?: Map<string, Kept>;
    /** What is painted out of the picture once room has been made on it. */
    bare?: Array<Rect & { color: string }>;
    /** Blocks read from a picture whose new words are set afresh in their place. */
    resets?: Map<string, Reset>;
    /**
     * The picture untouched, to cut letters from and read the print's font on,
     * where the caller has already painted over `context` — as every caller
     * must, to bare what new words ran over. Without it, letters are read from
     * `context` itself, which must then still be as printed.
     */
    letters?: CanvasRenderingContext2D;
  } = {},
): Promise<{ composed: Map<string, Composed>; shifts: Shift[] }> {
  const composed = new Map<string, Composed>();
  const settled = settledPage(printedPage);
  const canvasAtEntry = context.canvas;
  // Colours sampled when the picture was read can be inverted on patterned
  // pages; resample them from the untouched picture here so every plan,
  // erasure and redrawn word below uses the page's own paper and ink.
  const page: PageState = {
    ...settled,
    blocks: repairedBlocks(
      untouched ?? context,
      settled,
      canvasAtEntry.width / settled.width,
      canvasAtEntry.height / settled.height,
    ),
  };
  const scanned = page.blocks.some((block) => block.ocr);
  // A page of the PDF's own text is redrawn as its saved PDF draws it: nothing in the picture moves.
  const changed = !room
    ? []
    : page.blocks.filter((block) => (block.isNew ? scanned && Boolean(block.text.trim()) : Boolean(block.edited && block.ocr)));
  const plans: Array<{ block: TextBlock; plan: Plan; resolved: ResolvedFont; lettering: Lettering | null }> = [];
  const canvas = context.canvas;
  const sx = canvas.width / page.width;
  const sy = canvas.height / page.height;

  // Underlines and highlights would join letters up, so cut them from a copy without any.
  let letters = untouched ?? context;
  const barred = page.blocks.filter((block) => block.ocr && block.lines?.some((line) => line.rules));
  if (changed.length > 0 && barred.length > 0) {
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    letters = copy.getContext("2d", { willReadFrequently: true })!;
    letters.drawImage(untouched?.canvas ?? canvas, 0, 0);
    for (const block of barred) undress(letters, page, block, block.lines!);
  }
  const bars: Array<{ block: TextBlock; bars: Bar[] }> = [];

  // Every letter is cut out before anything is painted over.
  for (const block of changed) {
    const value = block.text.trim();
    const resolved = resolveFont(block, value, fonts);
    await loadFonts(resolved, value || " ");
    const heightFit = block.isNew ? 1 : heightFitOf(block, resolved);
    const sizedBlock: TextBlock =
      heightFit < 1
        ? {
            ...block,
            fontSize: block.fontSize * heightFit,
            original: block.original
              ? { ...block.original, fontSize: block.original.fontSize * heightFit }
              : block.original,
          }
        : block;
    let lettering = value ? await letteringFor(letters, picture, page, sizedBlock) : null;
    // Added text the picture has no lettering for is typed like any other.
    if (block.isNew && !lettering) continue;
    let measure = lettering ? inPoints(lettering, sx) : measurer(sizedBlock, resolved);
    // Longer words stop at a frame's side, and at anything printed beside them.
    const own = block.isNew ? { left: 0, right: page.width } : limitsOf(letters, page, block);
    const beside = block.isNew ? own : roomBeside(page, block);
    const limit = { left: Math.max(own.left, beside.left), right: Math.min(own.right, beside.right) };
    let sized: TextBlock = block.isNew ? block : { ...sizedBlock, limit };
    // New words set afresh where the printed ones could not take them: in the face and size that was chosen, as
    // small as they must be to keep to their line, over all that was printed there. The caller lays them out the same way.
    const afresh = !block.isNew ? resets?.get(block.id) : undefined;
    if (afresh && value) {
      // Laid out by the caller, in the size chosen for the block and as small as keeps each line to its room: draw
      // those very lines, at that size, over all that was printed there.
      const laidHere = laid?.get(block.id);
      if (laidHere?.reset) {
        const drawSize = laidHere.size ?? block.fontSize;
        const set = { ...sized, reset: true, fontSize: drawSize };
        const plan = laidPlan(set, laidHere, measure, lettering ? lettering.space / sx : undefined, lettering?.exact?.styles);
        for (const region of plan.erase) region.inkOnly = (block.lines?.length ? block.lines : set.lines ?? []).flatMap((line) => wordBoxes(block, line));
        plans.push({ block: set, plan, resolved, lettering });
        const words = plan.placed.filter((piece) => piece.typeset).map((piece) => piece.text);
        const matched = lettering?.matched;
        composed.set(block.id, { resolved, placed: plan.placed, drawn: matched ? undefined : lettering?.missing(words.join(" ")), matched, fontSize: drawSize });
        continue;
      }
      const was = block.original;
      const own = was?.fontSize ?? block.fontSize;
      const slope = slopeOf(block);
      const first = block.lines?.[0];
      const at = block.printed?.[0];
      if (at) {
        const width = was?.width ?? block.width;
        const x = block.align === "center" ? block.x + (block.width - width) / 2 : block.align === "right" ? block.x + block.width - width : block.x;
        const baseline = first && Math.abs(first.baseline - at.baseline) < 0.5 ? first.baseline + afresh.by : at.baseline + afresh.by;
        const printedLine: TextLine = { text: block.originalText, x, baseline, width };
        // Where its printed lines are printed from, each as far down from the first as it was.
        const lines = [printedLine, ...(block.printed ?? []).slice(1).map((line) => ({ ...line, x: line.x + x - at.x, baseline: baseline + line.baseline - at.baseline }))];
        sized = { ...sized, reset: true, lines, x, width, y: baseline - own * 0.95, height: own * 1.25 };
      } else sized = { ...sized, reset: true };
      if (afresh.size !== undefined) sized = { ...sized, fontSize: afresh.size };
      let drawn = sized;
      /** Set as small as the words must be to keep to their line, measured as they are drawn. */
      const fitted = async (from: TextBlock) => {
        let set = from;
        for (let round = 0; round < 2; round += 1) {
          const fit = fitOf(set, page, (text) => measure(text).advance);
          if (fit >= 1) break;
          set = blockAtSize(set, set.fontSize * fit);
          lettering = await letteringFor(letters, picture, page, set);
          measure = lettering ? inPoints(lettering, sx) : measurer(set, resolved);
        }
        return set;
      };
      drawn = await fitted(drawn);
      const exact = lettering?.exact?.block;
      const found = exact ? { ...drawn, ...exact, limit, reset: true } : drawn;
      drawn = await fitted(found);
      if (!lettering && afresh.size !== undefined) measure = measurer(drawn, resolved);
      const plan = reset(drawn, page, measure);
      for (const region of plan.erase) region.inkOnly = (block.lines?.length ? block.lines : drawn.lines ?? []).flatMap((line) => wordBoxes(block, line));
      plans.push({ block: drawn, plan, resolved, lettering });
      const words = plan.placed.filter((piece) => piece.typeset).map((piece) => piece.text);
      const matched = lettering?.matched;
      composed.set(block.id, { resolved, placed: plan.placed, drawn: matched ? undefined : lettering?.missing(words.join(" ")), matched, fontSize: drawn.fontSize });
      continue;
    }
    // Where the font is known, so is where each printed word really sits.
    const seated = lettering?.exact?.block;
    const placed = seated ? { ...sized, ...seated, limit } : sized;
    const room = block.isNew || !value ? 1 : fitOf(placed, page, (text) => measure(text).advance);
    if (room < 1) {
      // From the size in hand, not the block's: `sized` may already carry the
      // height fit, and losing it here would scale the picture's own letters
      // by room/heightFit instead of by room when they are cut again below.
      sized = { ...sized, fontSize: sized.fontSize * room };
      lettering = await letteringFor(letters, picture, page, sized);
      measure = lettering ? inPoints(lettering, sx) : measurer(sized, resolved);
    }
    const found = lettering?.exact?.block ? { ...sized, ...lettering.exact.block, limit } : sized;
    // Words that no longer fit the room they have are set smaller, whatever face they are drawn in.
    const fit = block.isNew || !value ? 1 : fitOf(found, page, (text) => measure(text).advance);
    if (fit < 1) {
      sized = { ...found, fontSize: found.fontSize * fit };
      lettering = await letteringFor(letters, picture, page, sized);
      measure = lettering ? inPoints(lettering, sx) : measurer(sized, resolved);
    }
    const set = lettering?.exact?.block ? { ...sized, ...lettering.exact.block, limit } : sized;
    const laidHere = laid?.get(block.id);
    // Words set where they were printed: the printed lines kept as they stand, and the rest set in their place, measured as the editor measured them.
    const stoodHere = !block.isNew && laidHere?.stand !== undefined ? kept?.get(block.id) : undefined;
    const plan = block.isNew
      ? added(block, page, resolved, measure)
      : set.reset
        ? reset(set, page, measure)
      : stoodHere && block.lines?.length && set.original
        ? standingPlan(sizedBlock, stoodHere, saidOf(sized.text))
      : laidHere
        ? laidPlan(set, laidHere, measure, lettering ? lettering.space / sx : undefined, lettering?.exact?.styles)
        : set.asPrinted !== undefined && set.lines?.length
          ? laidPlan(set, standingLayout(set), measure, lettering ? lettering.space / sx : undefined, lettering?.exact?.styles)
          : asPrinted(sized) && !set.reset
          ? replan(set, page, measure, lettering ? lettering.space / sx : undefined, lettering?.exact?.styles)
          : reset(set, page, measure);
    if (!block.isNew) {
      const worn = dress(found, plan.placed, measure);
      const shade = (color: string) => lettering?.shade(color) ?? color;
      plan.placed = worn.placed.map((piece) => (piece.color ? { ...piece, color: shade(piece.color) } : piece));
      bars.push({ block: found, bars: worn.bars.map((bar) => ({ ...bar, rule: { ...bar.rule, color: shade(bar.rule.color) } })) });
    }
    plans.push({ block: found, plan, resolved, lettering });
    const words = plan.placed.filter((piece) => piece.typeset).map((piece) => piece.text);
    const matched = lettering?.matched;
    composed.set(block.id, {
      resolved,
      placed: plan.placed,
      drawn: matched ? undefined : lettering?.missing(words.join(" ")),
      matched,
      fontSize: laidHere?.size ?? (fit < 1 ? found.fontSize : undefined),
    });
  }

  // Kept as printed, to see what follows what once old words are gone.
  const smaller = (id: string) => Math.max(0, (page.blocks.find((block) => block.id === id)?.fontSize ?? 0) - (composed.get(id)?.fontSize ?? Infinity));
  const growths: Growth[] = [
    ...grown,
    ...plans.flatMap(({ block, plan }) => (block.isNew ? [] : (growthOf([block], plan.placed, smaller(block.id)) ?? []))),
  ];
  // With the old words gone and the new ones not yet down, make room for longer text.
  const printed = growths.length || made.length ? context.getImageData(0, 0, canvas.width, canvas.height) : null;
  // Words of the page's own text moved down to make room for new lines set past a column: lifted out, and set down again where the page now has them.
  // Where a block set as printed was printed is made bare, as the words are set anew where the page now has them.
  for (const { block, lines, at, from } of made) {
    if (!from || !printed || !lines[0]) continue;
    const own = block.original?.fontSize ?? block.fontSize;
    const middle = lines[0].x + lines[0].width / 2;
    const was = shiftAt(at, middle, lines[0].baseline) + shiftAt(at, middle, lines[0].baseline - own * 0.5);
    if (Math.abs(was) < 0.5) continue;
    const left = Math.max(0, Math.floor((from.x - own * 0.2) * sx));
    const right = Math.min(canvas.width, Math.ceil((from.x + from.width + own * 0.2) * sx));
    const top = Math.max(1, Math.floor((from.y - own * 0.02) * sy));
    const bottom = Math.min(canvas.height - 1, Math.ceil((from.y + from.height + own * 0.02) * sy));
    if (right - left < 1 || bottom - top < 1) continue;
    const above = printed.data.slice(((top - 2) * printed.width + left) * 4, ((top - 2) * printed.width + right) * 4);
    const below = printed.data.slice(((bottom + 1) * printed.width + left) * 4, ((bottom + 1) * printed.width + right) * 4);
    const out = context.createImageData(right - left, bottom - top);
    for (let row = 0; row < bottom - top; row += 1) {
      const share = bottom - top > 1 ? row / (bottom - top - 1) : 0.5;
      for (let column = 0; column < right - left; column += 1) {
        for (let c = 0; c < 3; c += 1) out.data[(row * (right - left) + column) * 4 + c] = above[column * 4 + c] + (below[column * 4 + c] - above[column * 4 + c]) * share;
        out.data[(row * (right - left) + column) * 4 + 3] = 255;
      }
    }
    context.putImageData(out, left, top);
  }
  const liftedLines = made.flatMap(({ block, lines, at }) => {
    const own = block.original?.fontSize ?? block.fontSize;
    const first = lines[0];
    const last = lines[lines.length - 1];
    if (!first || !last) return [];
    const x0 = Math.min(...lines.map((line) => line.x)) - own * 0.2;
    const x1 = Math.max(...lines.map((line) => line.x + line.width)) + own * 0.2;
    const top = first.baseline - own * 0.95;
    const bottom = last.baseline + own * 0.3;
    const middle = first.x + first.width / 2;
    const was = shiftAt(at, middle, first.baseline) + shiftAt(at, middle, first.baseline - own * 0.5);
    return [{ x0, x1, y0: top + was, y1: bottom + was, middle, own, base: first.baseline }];
  });
  // The caller paints out what stays printed once it knows where the rest is set.
  if (!keep) paintCovers(context, page, covers);

  // Lines that change lose their underlines and highlights; they are redrawn below.
  for (const { block, plan } of plans) {
    if (!block.isNew) undress(context, page, block, (block.lines ?? []).filter((line) => !plan.kept?.includes(line)));
  }

  // Lift the words that move before anything is painted over.
  const lifted = plans.flatMap(({ block, plan }) =>
    plan.moves.flatMap(({ word, line, dx, dy }) => {
      const area = region(block, line, word.x, word.x + word.width, block.fontSize * 0.08, block.fontSize * 0.08);
      const x = Math.max(0, Math.floor(area.x * sx));
      const y = Math.max(0, Math.floor(area.y * sy));
      const width = Math.min(canvas.width, Math.ceil((area.x + area.width) * sx)) - x;
      const height = Math.min(canvas.height, Math.ceil((area.y + area.height) * sy)) - y;
      if (width < 1 || height < 1) return [];
      return [{ x, y, width, height, dx: dx * sx, dy: dy * sy, ink: context.getImageData(x, y, width, height), block }];
    }),
  );

  eraseRegions(
    context,
    plans
      .flatMap(({ plan }) => plan.erase)
      .map((area) => ({ ...area, x: area.x * sx, y: area.y * sy, width: area.width * sx, height: area.height * sy })),
  );

  // What each moved word added to its background, taken before any is put down.
  const marks = lifted.map((word) => {
    const bare = context.getImageData(word.x, word.y, word.width, word.height).data;
    const added = new Int16Array(word.width * word.height * 3);
    for (let i = 0; i < word.width * word.height; i += 1) {
      const d = [0, 1, 2].map((c) => word.ink.data[i * 4 + c] - bare[i * 4 + c]);
      if (Math.max(Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])) > GRAIN) added.set(d, i * 3);
    }
    return added;
  });
  // With the old words gone and the new ones not yet down, make room for longer text.
  const shifts = printed ? makeRoom(context, page, growths, printed) : [];
  // What the caller says is painted out of the picture, once room has been made on it.
  for (const area of bare) {
    context.fillStyle = area.color;
    context.fillRect(area.x * sx, area.y * sy, area.width * sx, area.height * sy);
  }
  // Moved words are lifted out of the page and set down again where the page now has them.
  for (const each of liftedLines) {
    if (!printed) break;
    const delta = shiftAt(shifts, each.middle, each.base) + shiftAt(shifts, each.middle, each.base - each.own * 0.5);
    if (Math.abs(delta) < 0.5) continue;
    const x = Math.max(0, Math.floor(each.x0 * sx));
    const y = Math.max(0, Math.floor(each.y0 * sy));
    const width = Math.min(canvas.width, Math.ceil(each.x1 * sx)) - x;
    const height = Math.min(canvas.height, Math.ceil(each.y1 * sy)) - y;
    if (width < 1 || height < 1) continue;
    const ink = context.getImageData(x, y, width, height);
    const edge = (row: number) => Math.min(printed.height - 1, Math.max(0, row));
    const paper = [y - 2, y + height + 1].map((row) => printed.data.slice((edge(row) * printed.width + x) * 4, (edge(row) * printed.width + x) * 4 + width * 4));
    const out = context.createImageData(width, height);
    for (let row = 0; row < height; row += 1) {
      const share = height > 1 ? row / (height - 1) : 0.5;
      for (let px = 0; px < width; px += 1) {
        const i = (row * width + px) * 4;
        for (let c = 0; c < 3; c += 1) out.data[i + c] = paper[0][px * 4 + c] + (paper[1][px * 4 + c] - paper[0][px * 4 + c]) * share;
        out.data[i + 3] = 255;
      }
    }
    context.putImageData(out, x, y);
    const target = y + Math.round(delta * sy);
    if (target >= 0 && target + height <= canvas.height) context.putImageData(ink, x, target);
  }
  const moved: Array<{ block: TextBlock; dx: number; dy: number }> = [];
  for (const { block, plan } of plans) {
    // What the user added stays where it was put.
    const by = block.isNew ? 0 : shiftOf(shifts, block);
    const slope = slopeOf(block);
    // Shorter than it was, a centred or right-set line moves back into place along its own tilt.
    const first = block.lines?.[0];
    let dx = 0;
    if (!block.isNew && first && slope === 0 && block.align !== "left") {
      // A picture's printed words are where they were inked, not the padded box round them.
      const printedBoxes = block.ocr ? (block.lines ?? []).flatMap((line) => wordBoxes(block, line)) : [];
      const printedLeft = printedBoxes.length ? Math.min(...printedBoxes.map((box) => box.x)) : Math.min(...block.lines!.map((line) => line.x));
      const printedRight = printedBoxes.length ? Math.max(...printedBoxes.map((box) => box.x + box.width)) : Math.max(...block.lines!.map((line) => line.x + line.width));
      const left = Math.min(...plan.placed.map((piece) => piece.x));
      const right = Math.max(...plan.placed.map((piece) => piece.x + piece.width));
      if (block.align === "center") dx = (printedLeft + printedRight - left - right) / 2;
      else dx = printedRight - right;
      if (Math.abs(dx) < 0.5 || !Number.isFinite(dx)) dx = 0;
    }
    const dy = by - slope * dx;
    if (dx || dy) moved.push({ block, dx, dy });
    for (const piece of plan.placed) {
      piece.baseline += dy;
      piece.x += dx;
    }
    for (const each of bars) {
      if (each.block !== block) continue;
      for (const bar of each.bars) {
        bar.baseline += dy;
        bar.x += dx;
      }
    }
  }
  for (const { block, dx, dy } of moved) {
    const done = composed.get(block.id);
    if (!done) continue;
    composed.set(block.id, {
      ...done,
      shifts: [...(done.shifts ?? []), { cut: 0, end: 0, delta: dy, slope: 0, x0: 0, x1: 0, dx, block: block.id }],
    });
  }

  lifted.forEach((word, index) => {
    // Moved by whole pixels, a word keeps every one as it was printed. Landing it
    // on a fraction means resampling, which shows as softness; half a pixel off
    // doesn't show at all.
    const x = word.x + Math.round(word.dx);
    const y = word.y + Math.round(word.dy + shiftOf(shifts, word.block) * sy);
    if (x + word.width <= 0 || y + word.height <= 0 || x >= canvas.width || y >= canvas.height) return;
    const target = context.getImageData(x, y, word.width, word.height);
    const added = marks[index];
    for (let i = 0; i < word.width * word.height; i += 1) {
      for (let c = 0; c < 3; c += 1) target.data[i * 4 + c] += added[i * 3 + c];
    }
    context.putImageData(target, x, y);
  });

  for (const { block, plan, lettering, resolved } of plans) {
    if (!lettering) continue;
    // Settled in one face, as a PDF block is: a lettering that is a matched
    // look-alike wholesale would change the changed words' face the moment
    // the block settles, away from the face they were just typed and dragged
    // in. Leave those to typesetting below, in the face the words were seen
    // in while editing, where every letter is set alike. The block is then
    // reported as set in its matched face, which is true.
    if (lettering.matched) {
      const done = composed.get(block.id);
      if (done) composed.set(block.id, { ...done, matched: done.resolved.label, drawn: undefined });
      continue;
    }
    let painted = false;
    const turned = block.angle ?? 0;
    const slope = Math.tan((turned * Math.PI) / 180);
    // Words this block itself printed, in letters of its own: painted from
    // the picture, exactly as they stand there. A word with a letter the
    // block never printed is typeset instead — a letter borrowed from
    // another block, or fitted from a look-alike, can stand grossly wrong
    // in the line, raised far above its neighbours or sunk below them.
    const own = (text: string) => !lettering.lacksOwn(text).length && !lettering.missing(text).length;
    for (const piece of plan.placed) {
      if (!piece.typeset) continue;
      // Lettering is cut at the size it was printed in: a piece set at another size is typeset in that size below.
      if (piece.style?.size !== undefined && Math.abs(piece.style.size - block.fontSize) > 0.01) continue;
      // A piece left exactly as it was printed is painted whole, in its own
      // letters at their printed places, as it always was.
      const unchanged = printedLinesOf(block).some(
        (line) =>
          Math.abs(line.baseline + slope * (piece.x - line.x) - piece.baseline) < 0.6 &&
          Math.abs(line.x - piece.x) < 1 &&
          line.text.replace(/\s+/g, " ").trim() === piece.text.replace(/\s+/g, " ").trim(),
      );
      if (unchanged) {
        lettering.paint(context, piece.text, piece.x * sx, piece.baseline * sy, turned, piece.color, piece.style);
        piece.typeset = false;
        piece.fresh = true;
        painted = true;
        continue;
      }
      const tokens = piece.text.match(/\S+|\s+/g) ?? [piece.text];
      if (tokens.length <= 1) {
        if (!own(piece.text)) continue;
        lettering.paint(context, piece.text, piece.x * sx, piece.baseline * sy, turned, piece.color, piece.style);
        piece.typeset = false;
        piece.fresh = true;
        painted = true;
        continue;
      }
      // Several words in one piece: paint the words the block itself
      // printed, word by word, and typeset only the words it didn't. Words
      // left as they were printed are never set from the block's text,
      // which for a picture is only the reader's guess at them.
      let x = piece.x;
      const drawn: Placed[] = [];
      for (const token of tokens) {
        const advance = lettering.measure(token).advance / sx;
        if (!/\s/.test(token)) {
          const baseline = piece.baseline + slope * (x - piece.x);
          if (own(token)) {
            lettering.paint(context, token, x * sx, baseline * sy, turned, piece.color, piece.style);
            painted = true;
          } else {
            drawn.push({ text: token, x, baseline, width: advance, typeset: true, color: piece.color, style: piece.style });
          }
        }
        x += advance;
      }
      if (drawn.length) {
        context.save();
        context.setTransform(sx, 0, 0, sy, 0, 0);
        drawPlaced(context, block, resolved, drawn);
        context.restore();
      }
      piece.typeset = false;
      piece.fresh = true;
    }
    if (painted) {
      const done = composed.get(block.id);
      if (done && !done.lettered) composed.set(block.id, { ...done, lettered: true });
    }
  }

  if (typeset) {
    context.save();
    context.setTransform(sx, 0, 0, sy, 0, 0);
    for (const { block, plan, resolved } of plans) drawPlaced(context, block, resolved, plan.placed);
    context.restore();
  }
  context.save();
  context.setTransform(sx, 0, 0, sy, 0, 0);
  // One page is printed one way  context.save();
  context.setTransform(sx, 0, 0, sy, 0, 0);
  // One page is printed one way: any underline seen breaking says they all do.
  const skips = page.blocks.some((block) => block.lines?.some((line) => line.rules?.some((rule) => rule.skips)));
  for (const each of bars) paintBars(context, each.block, each.bars, skips);
  context.restore();
  return { composed, shifts };
}
