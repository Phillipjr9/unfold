/**
 * Group printed lines into the paragraphs people edit. Used for PDF text and
 * for text read from pictures.
 */
import type { BlockAlign, FontKey } from "@/lib/types";

/** A run of text as printed. `trailing`: its width counts tracking after the last letter too. */
export type Piece = { text: string; width: number; trailing?: boolean };

export type RawLine = {
  raw: string;
  x: number;
  y: number;
  height: number;
  fontSize: number;
  fontFamily: FontKey;
  fontName?: string;
  docFont?: string;
  bold: boolean;
  italic: boolean;
  align: BlockAlign;
  endX: number;
  cy: number;
  /** For text read from a picture: `y` with the page's tilt taken out. */
  level?: number;
  /** The printed width of each run of text, for measuring letter spacing. */
  pieces?: Piece[];
  /** For a line starting with a bullet set apart: where the words after it start. */
  lead?: number;
};

export type ParagraphDraft = {
  lines: RawLine[];
  align: BlockAlign;
};

const BULLET_START = /^\s*(?:[•▪◦‣·●○]|[-–—]\s|\d{1,2}[.)]\s)/;
const PAGE_NUMBER_ONLY = /^(?:page\s*)?\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?$/i;

export function weightedMedianSize(lines: RawLine[]): number {
  const entries = lines
    .map((line) => ({ value: line.fontSize, weight: Math.max(1, line.raw.length) }))
    .sort((a, b) => a.value - b.value);
  if (entries.length === 0) return 11;
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let running = 0;
  for (const entry of entries) {
    running += entry.weight;
    if (running >= total / 2) return entry.value;
  }
  return entries[entries.length - 1].value;
}

/** Long enough to have been wrapped rather than ended. */
const long = (line: RawLine) => line.endX - line.x > line.fontSize * 12;
/** A line that stops mid-sentence, and one that picks it up. */
const readsOn = (above: RawLine, below: RawLine) =>
  long(above) && /[\p{Ll}\p{N},]$/u.test(above.raw) && /^\p{Ll}/u.test(below.raw);
const spaceBetween = (above: RawLine, below: RawLine) =>
  (below.level ?? below.y) - ((above.level ?? above.y) + above.height);

/**
 * The space, in ems, the page leaves between lines that plainly carry on. It is
 * wide in double-spaced text.
 */
export function runningSpace(lines: RawLine[]): number | undefined {
  const spaces = lines.slice(1).flatMap((below, index) => {
    const above = lines[index];
    const space = spaceBetween(above, below) / above.fontSize;
    return readsOn(above, below) && space > 0 && space < 1.5 ? [space] : [];
  });
  return spaces.sort((a, b) => a - b)[spaces.length >> 1];
}

/** Whether `line` is a paragraph's indented first line, with `next` under it. */
export function isIndented(line: RawLine, next: RawLine) {
  const size = next.fontSize;
  const indent = line.x - next.x;
  return (
    indent > 2 && indent <= size * 5 && long(line) && line.endX >= next.endX - size * 2 &&
    line.lead === undefined && !BULLET_START.test(line.raw)
  );
}

/** Whether `line` carries on the paragraph so far; `running` is the page's running space. */
export function canJoinParagraph(
  draft: ParagraphDraft,
  line: RawLine,
  bodySize: number,
  running?: number,
): boolean {
  const last = draft.lines[draft.lines.length - 1];
  if (!last) return false;
  if (line.align !== last.align) return false;
  if (
    line.fontFamily !== last.fontFamily ||
    line.bold !== last.bold ||
    line.italic !== last.italic
  ) {
    return false;
  }

  const size = last.fontSize;
  if (Math.abs(line.fontSize - size) > Math.max(0.7, size * 0.09)) return false;
  if (BULLET_START.test(line.raw)) return false;
  if (PAGE_NUMBER_ONLY.test(last.raw) || PAGE_NUMBER_ONLY.test(line.raw)) return false;

  const gap = spaceBetween(last, line);
  if (gap < -size * 0.35) return false;

  const heading = size > bodySize * 1.18;
  // Widely leaded lines belong together when they read on, or are spaced like
  // ones that do.
  const spaced = readsOn(last, line) || (running !== undefined && long(last) && Math.abs(gap / size - running) < 0.15);
  // Positions measured from a picture wobble a little, so allow a bit more.
  const usual = line.level === undefined ? 0.62 : 0.7;
  const maxGap = size * (heading ? 0.45 : spaced ? 1.5 : usual);
  if (gap > maxGap) return false;

  if (line.align === "center") {
    const lastCenter = last.x + (last.endX - last.x) / 2;
    const lineCenter = line.x + (line.endX - line.x) / 2;
    return Math.abs(lineCenter - lastCenter) <= Math.max(5, size * 1.1);
  }

  const tolerance = Math.max(3, size * (heading ? 3 : 1.2));
  const indented = draft.lines.length === 1 && line.align === "left" && !heading && isIndented(last, line);
  return indented || Math.abs(line.x - last.x) <= tolerance;
}

export function groupParagraphs(lines: RawLine[], bodySize: number): ParagraphDraft[] {
  const drafts: ParagraphDraft[] = [];
  const running = runningSpace(lines);
  for (const line of lines) {
    const previous = drafts[drafts.length - 1];
    if (previous && canJoinParagraph(previous, line, bodySize, running)) {
      previous.lines.push(line);
    } else {
      drafts.push({ lines: [line], align: line.align });
    }
  }
  return drafts;
}

/** The paragraph's text. `breaks` names the lines that were ended on purpose. */
export function joinParagraphLines(lines: RawLine[], breaks?: Set<number>): string {
  let text = "";
  let ended = false;
  for (const [index, line] of lines.entries()) {
    const piece = line.raw.replace(/\s+/g, " ").trim();
    if (piece) {
      if (!text) text = piece;
      else if (ended) text = `${text}\n${piece}`;
      else if (/[-‐‑]$/.test(text) && /^[a-zà-ÿ]/.test(piece)) text = `${text.slice(0, -1)}${piece}`;
      else text = `${text} ${piece}`;
      ended = false;
    }
    if (breaks?.has(index)) ended = true;
  }
  return text;
}

/** A figure: a price, a count, a percentage. Columns of them line up on the right. */
export const isFigure = (value: string) => /^[(+−-]?[$€£¥₹]?\s?\d[\d,.\s]*(?:%|\s?[$€£]|\s?[A-Z]{3})?\)?$/.test(value.trim());
