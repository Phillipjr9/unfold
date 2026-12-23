"use client";

/**
 * Redraw the changed text of a picture. Words that stay as they were keep
 * their own pixels, moved along if they have to be. New words are set in the
 * picture's own lettering where it has any in that style, and typeset in the
 * matched font where it doesn't. The editor's preview and every export share
 * this, so they agree.
 */
import type { DocumentFont } from "@/lib/fonts/document";
import { justify, piecesOf, placeLines, textBox } from "@/lib/fonts/layout";
import { loadLibraryFace } from "@/lib/fonts/library";
import { resolveFont, type ResolvedFont } from "@/lib/fonts/resolve";
import { normalizeHexColor } from "@/lib/format";
import type { PageState, TextBlock, TextLine } from "@/lib/types";
import { dress, paintBars, undress, type Bar } from "./dress";
import { eraseRegions, type EraseRegion, type Rgb } from "./erase";
import { letteringFor, type Lettering } from "./lettering";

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
};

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
type Measure = (text: string) => Extent;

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
    context.scale(block.fontSize / 100, block.fontSize / 100);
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

type Word = { text: string; x: number; width: number; line: number; index: number };
type Token = { text: string; old: Word | null };
type Move = { word: Word; line: TextLine; dx: number; dy: number };
type Plan = {
  erase: EraseRegion[];
  moves: Move[];
  placed: Placed[];
  /** Printed lines that are not touched. */
  kept?: TextLine[];
};

function rgb(hex: string): Rgb {
  const value = normalizeHexColor(hex, "#000000").slice(1);
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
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
      rows[source?.line ?? 0].push({ text: words[k], old: null });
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
function justifiedEdge(block: TextBlock, lines: TextLine[]) {
  const angle = ((block.angle ?? 0) * Math.PI) / 180;
  const [cos, sin, slope] = [Math.cos(angle), Math.sin(angle), Math.tan(angle)];
  /** How far along the reading direction a printed line runs. */
  const reach = (line: TextLine) => {
    const last = line.words![line.words!.length - 1];
    const to = last.x + last.width;
    return to * cos + (line.baseline + slope * (to - line.x)) * sin;
  };
  const inner = lines.slice(0, -1);
  const far = Math.max(...inner.map(reach));
  return {
    full: inner.map((line) => far - reach(line) < block.fontSize * 0.3),
    endOf: (line: TextLine) => (far - (line.baseline - slope * line.x) * sin) * cos,
  };
}

/** How a changed block that keeps its style is put back together. */
function replan(block: TextBlock, page: PageState, measure: Measure, wordSpace?: number): Plan {
  const lines = block.lines!;
  const size = block.fontSize;
  const slope = slopeOf(block);
  const printed: Word[] = [];
  lines.forEach((line, at) => {
    for (const word of line.words!) printed.push({ ...word, line: at, index: printed.length });
  });

  const edge = block.justified && block.align === "left" && lines.length > 1 ? justifiedEdge(block, lines) : null;
  /** Whether a printed line's spaces were stretched, and so can't be used again. */
  const full = (row: number) => Boolean(edge?.full[row]);
  const spaces = printed
    .slice(1)
    .flatMap((word, i) => (word.line === printed[i].line && !full(word.line) ? [word.x - printed[i].x - printed[i].width] : []))
    .filter((space) => space > 0);
  const space = median(spaces) ?? wordSpace ?? measure(" ").advance;
  /** Space a letter leaves beside its ink, on the side facing the neighbouring word. */
  const beside = (word: string, side: "before" | "after") => {
    const letters = [...word];
    const extent = measure(side === "before" ? letters[0] : letters[letters.length - 1]);
    return side === "before" ? -extent.left : extent.advance - extent.right;
  };
  // The printed space after one word or before the next, so layout is unchanged where the words are.
  const gap = (a: Token, b: Token) => {
    /** A printed gap between ink, allowing for different letters now facing each other. */
    const reused = (left: Word, right: Word) =>
      right.x -
      left.x -
      left.width +
      beside(a.text, "after") +
      beside(b.text, "before") -
      beside(left.text, "after") -
      beside(right.text, "before");
    const after = a.old && printed[a.old.index + 1];
    if (a.old && after && after.line === a.old.line && !full(a.old.line)) return reused(a.old, after);
    const before = b.old && printed[b.old.index - 1];
    if (b.old && before && before.line === b.old.line && !full(b.old.line)) return reused(before, b.old);
    return space;
  };
  const inkWidth = (token: Token) => {
    if (token.old) return token.old.width;
    const extent = measure(token.text);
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
  /** A row's words set in turn, against the edge the block keeps, or `stretch`ed to both. */
  const layout = (tokens: Token[], row: number, stretch = false) => {
    // New words next to each other are set as one, with the font's own spacing.
    const units: Token[] = [];
    for (const token of tokens) {
      const last = units[units.length - 1];
      if (!stretch && last && !last.old && !token.old) units[units.length - 1] = { text: `${last.text} ${token.text}`, old: null };
      else units.push(token);
    }
    const widths = units.map(inkWidth);
    let gaps = units.slice(1).map((token, i) => gap(units[i], token));
    let total = widths.reduce((sum, width) => sum + width, 0) + gaps.reduce((sum, width) => sum + width, 0);
    const { from, to } = extent(row);
    if (stretch && gaps.length > 0) {
      const spread = (edge!.endOf(lineAt(row)) - from - total) / gaps.length;
      gaps = gaps.map((width) => width + spread);
      total += spread * gaps.length;
    }
    const start = block.align === "right" ? to - total : block.align === "center" ? (from + to - total) / 2 : from;
    return { units, widths, gaps, total, start };
  };
  /** `spare` is how far past a justified edge the words may run, measuring being what it is. */
  const fits = (tokens: Token[], row: number, spare = size * 0.1) => {
    if (tokens.length === 0 || untouched(tokens, row)) return true;
    const { start, total } = layout(tokens, row);
    if (edge) return total <= edge.endOf(lineAt(row)) - extent(row).from + spare;
    return start >= box.x - 1 && start + total <= box.x + box.width + 1;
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
  const close = Math.max(0.75, size * 0.05);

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

    if (!stretch && tokens.every((token) => !token.old)) {
      // Nothing to keep, so set the line in one piece with the font's own spacing.
      const text = tokens.map((token) => token.text).join(" ");
      const { advance } = measure(text);
      const printedAt = extent(row);
      from =
        block.align === "right"
          ? printedAt.to - advance
          : block.align === "center"
            ? (printedAt.from + printedAt.to - advance) / 2
            : line.x;
      placed.push({ text, x: from, baseline: level(from), width: advance, typeset: true });
    } else {
      let cursor = start;
      units.forEach((token, i) => {
        const { old } = token;
        if (old && old.line === row && Math.abs(cursor - old.x) <= close) {
          stays.add(old);
          placed.push({ text: token.text, x: old.x, baseline: level(old.x), width: old.width, typeset: false });
          // What follows is measured from where it really is, unless the spaces must add up to the line.
          if (!stretch) cursor = old.x;
        } else if (old) {
          moves.push({ word: old, line: lines[old.line], dx: cursor - old.x, dy: level(cursor) - level(old.x, lines[old.line]) });
          placed.push({ text: token.text, x: cursor, baseline: level(cursor), width: old.width, typeset: false });
        } else {
          const x = cursor + measure(token.text).left;
          placed.push({ text: token.text, x, baseline: level(x), width: measure(token.text).advance, typeset: true });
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
    if (other.baseline > line.baseline) bottom = Math.min(bottom, Math.max(other.top - 0.5, line.baseline + descent));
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
  const lines: TextLine[] = block.lines ?? [{ text: "", x: block.x, width: block.width, baseline: block.y + size }];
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

/** A restyled block is taken out whole and typeset afresh. */
function reset(block: TextBlock, page: PageState, measure: Measure): Plan {
  const value = block.text.trim();
  const lines = value
    ? placeLines(block, page, value, (text) => measure(text).advance, { ascent: 0.9, descent: 0.23 })
    : [];
  const slope = slopeOf(block);
  const origin = block.lines?.[0]?.x ?? block.x;
  return {
    erase: erasing(block, new Set()),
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

/** Ignore differences this small between a word and its background: grain. */
const GRAIN = 14;

/** A lettering's measurements in page points, rather than picture pixels. */
function inPoints(lettering: Lettering, sx: number): Measure {
  return (text) => {
    const { advance, left, right } = lettering.measure(text);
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
 * the picture as it was; `picture` identifies it between calls.
 */
export async function composePicture(
  context: CanvasRenderingContext2D,
  page: PageState,
  fonts: DocumentFont[],
  { typeset = true, picture = context.canvas }: { typeset?: boolean; picture?: object } = {},
): Promise<Map<string, Composed>> {
  const scanned = page.blocks.some((block) => block.ocr);
  const changed = page.blocks.filter((block) =>
    block.isNew ? scanned && Boolean(block.text.trim()) : Boolean(block.edited && block.ocr),
  );
  const composed = new Map<string, Composed>();
  const plans: Array<{ block: TextBlock; plan: Plan; resolved: ResolvedFont; lettering: Lettering | null }> = [];
  const canvas = context.canvas;
  const sx = canvas.width / page.width;
  const sy = canvas.height / page.height;

  // Underlines and highlights would join letters up, so cut them from a copy without any.
  let letters = context;
  const barred = page.blocks.filter((block) => block.ocr && block.lines?.some((line) => line.rules));
  if (changed.length > 0 && barred.length > 0) {
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    letters = copy.getContext("2d", { willReadFrequently: true })!;
    letters.drawImage(canvas, 0, 0);
    for (const block of barred) undress(letters, page, block, block.lines!);
  }
  const bars: Array<{ block: TextBlock; bars: Bar[] }> = [];

  // Every letter is cut out before anything is painted over.
  for (const block of changed) {
    const value = block.text.trim();
    const resolved = resolveFont(block, value, fonts);
    await loadFonts(resolved, value || " ");
    const lettering = value ? await letteringFor(letters, picture, page, block) : null;
    // Added text the picture has no lettering for is typed like any other.
    if (block.isNew && !lettering) continue;
    const measure = lettering ? inPoints(lettering, sx) : measurer(block, resolved);
    const plan = block.isNew
      ? added(block, page, resolved, measure)
      : asPrinted(block)
        ? replan(block, page, measure, lettering ? lettering.space / sx : undefined)
        : reset(block, page, measure);
    if (!block.isNew) {
      const worn = dress(block, plan.placed, measure);
      plan.placed = worn.placed;
      bars.push({ block, bars: worn.bars });
    }
    plans.push({ block, plan, resolved, lettering });
    const words = plan.placed.filter((piece) => piece.typeset).map((piece) => piece.text);
    composed.set(block.id, { resolved, placed: plan.placed, drawn: lettering?.missing(words.join(" ")) });
  }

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
      return [{ x, y, width, height, dx: Math.round(dx * sx), dy: Math.round(dy * sy), ink: context.getImageData(x, y, width, height) }];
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
  lifted.forEach((word, index) => {
    const x = word.x + word.dx;
    const y = word.y + word.dy;
    if (x + word.width <= 0 || y + word.height <= 0 || x >= canvas.width || y >= canvas.height) return;
    const target = context.getImageData(x, y, word.width, word.height);
    for (let i = 0; i < word.width * word.height; i += 1) {
      for (let c = 0; c < 3; c += 1) target.data[i * 4 + c] += marks[index][i * 3 + c];
    }
    context.putImageData(target, x, y);
  });

  for (const { block, plan, lettering } of plans) {
    if (!lettering) continue;
    for (const piece of plan.placed) {
      if (!piece.typeset) continue;
      lettering.paint(context, piece.text, piece.x * sx, piece.baseline * sy, block.angle ?? 0, piece.color);
      piece.typeset = false;
      piece.fresh = true;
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
  for (const each of bars) paintBars(context, each.block, each.bars);
  context.restore();
  return composed;
}
