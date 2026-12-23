/**
 * Line breaking and placement shared by the editor and the exports, so what is
 * on screen is what comes out.
 */
import { clamp, coverBleed } from "@/lib/format";
import { growthOf, type Growth } from "@/lib/image/reflow";
import type { PageState, TextBlock, TextLine, TextRule } from "@/lib/types";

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
export function textBox(block: TextBlock, page: PageState): { x: number; width: number } {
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
  /** Which word of the block's text it starts with. */
  word?: number;
  /** A colour, underlines or highlights of its own. */
  mark?: Mark;
};

/** How printed words were dressed, apart from their font. */
export type Mark = { color?: string; rules: Array<Omit<TextRule, "from" | "to">> };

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
export function barsOf(line: PlacedLine, size: number, layer: "under" | "over") {
  return (line.mark?.rules ?? [])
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
function printedWords(lines: TextLine[]): { words: Array<{ text: string; line: number; at: number }>; split: Set<number> } {
  const words: Array<{ text: string; line: number; at: number }> = [];
  const split = new Set<number>();
  for (const [line, printed] of lines.entries()) {
    for (const [index, text] of (printed.text.match(/\S+/g) ?? []).entries()) {
      const last = words[words.length - 1];
      if (index === 0 && last && /[-‐‑]$/.test(last.text) && /^[a-zà-ÿ]/.test(text)) {
        last.text = `${last.text.slice(0, -1)}${text}`;
        split.add(line);
      } else {
        words.push({ text, line, at: index });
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
function markOf(line: TextLine, index: number, measure: (value: string) => number): Mark | undefined {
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
  return color || rules.length ? { color, rules } : undefined;
}

/**
 * How each word of a block's new text is dressed, going by the printed words it
 * replaces or has been put among.
 */
export function marksFor(block: TextBlock, text: string, measure: (value: string) => number): Array<Mark | undefined> | undefined {
  const lines = block.lines;
  if (!lines?.some((line) => line.rules || line.tints)) return undefined;
  const printed = printedWords(lines).words;
  const marks = printed.map(({ line, at }) => markOf(lines[line], at, measure));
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

/** Split lines where the colour, underline or highlight changes. */
function dressed(lines: PlacedLine[], marks: Array<Mark | undefined>, measure: (value: string) => number): PlacedLine[] {
  return lines.flatMap((line) => {
    const words = [...line.text.matchAll(/\S+/g)];
    const runs: Array<{ from: number; to: number; key: string; mark?: Mark }> = [];
    for (const index of words.keys()) {
      const mark = marks[(line.word ?? 0) + index];
      const key = JSON.stringify(mark ?? null);
      const last = runs[runs.length - 1];
      if (last?.key === key) last.to = index + 1;
      else runs.push({ from: index, to: index + 1, key, mark });
    }
    if (runs.length < 2) return [{ ...line, mark: runs[0]?.mark }];
    const room = (value: string) => measure(value) + (line.spread ?? 0) * (value.split(" ").length - 1);
    return runs.map(({ from, to, mark }) => {
      const start = words[from].index;
      const text = line.text.slice(start, words[to - 1].index + words[to - 1][0].length);
      return { ...line, text, x: line.x + room(line.text.slice(0, start)), width: room(text), mark };
    });
  });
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

/** Stretch the lines of a justified block to its right edge, all but the last of each paragraph. */
export function justify(block: TextBlock, page: PageState, lines: PlacedLine[]): PlacedLine[] {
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
  const lines = text.trim() ? justify(block, page, placeLines(block, page, text, measure, metrics)) : [];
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
    if (block.align === "center") x = (line < count ? at.x + at.width / 2 : block.x + block.width / 2) - natural / 2;
    if (block.align === "right") x = (line < count ? at.x + at.width : right) - natural;
    const ends = to >= tokens.length || tokens[to].breaks > 0;
    const spread =
      block.justified && block.align === "left" && !ends && stretchable(natural, right - x)
        ? spreadTo(value, natural, right - x, size)
        : undefined;
    layout.lines.push({ text: value, x, baseline, width: spread === undefined ? natural : right - x, spread, word: from });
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
const printedSize = (block: TextBlock) => block.original?.fontSize ?? block.fontSize;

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

/** The PDF's own blocks that have to be set again: the changed ones, and any flowing with them. */
/** The changed text that now ends higher or lower than it was printed. */
export function growthsOf(page: PageState, layouts: Map<string, Layout>): Growth[] {
  // Text that flows from block to block ends where the last of them does.
  const groups = changedFlows(page).map((rows) => [...new Set(rows.flat().map((segment) => segment.block))]);
  const grouped = new Set(groups.flat());
  for (const block of retypedBlocks(page)) if (!grouped.has(block)) groups.push([block]);
  return groups.flatMap((blocks) => {
    const baselines = blocks.flatMap((block) => {
      const layout = layouts.get(block.id);
      return layout ? [...layout.lines, ...layout.kept] : [];
    });
    return growthOf(blocks, baselines) ?? [];
  });
}

export function retypedBlocks(page: PageState): TextBlock[] {
  const blocks = new Set(page.blocks.filter((block) => block.edited && !block.isNew && !block.ocr));
  for (const { block } of changedFlows(page).flat(2)) blocks.add(block);
  return page.blocks.filter((block) => blocks.has(block));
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
function flowParagraph(rows: Row[], settingOf: (block: TextBlock) => Setting): Array<[string, Layout]> {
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
  return blocks.map((block): [string, Layout] => [block.id, layouts.get(block)!]);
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
  const layouts = new Map(
    changedFlows(page).flatMap((rows) =>
      rows.length > 1 ? flowParagraph(rows, settingOf) : flowRow(page, rows[0].map((segment) => segment.block), settingOf),
    ),
  );
  for (const block of retypedBlocks(page)) {
    const { text, measure, metrics } = settingOf(block);
    const layout = layouts.get(block.id) ?? layoutChanged(block, page, text, measure, metrics);
    layouts.set(block.id, layout);
    const marks = marksFor(block, text, measure);
    if (marks) layout.lines = dressed(layout.lines, marks, measure);
    // Printed bars and fills reach past what covers the letters.
    const size = block.original?.fontSize ?? block.fontSize;
    for (const line of block.lines ?? []) {
      if (layout.kept.includes(line)) continue;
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
