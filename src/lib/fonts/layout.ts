/**
 * Line breaking and placement shared by the editor and the exports, so what is
 * on screen is what comes out.
 */
import type { PageState, TextBlock } from "@/lib/types";

/** Whether a block was printed as a single line. */
export function isSingleLine(block: TextBlock): boolean {
  return block.lines ? block.lines.length <= 1 : block.height < block.fontSize * 1.8;
}

/**
 * The box text wraps in. A block's width is its exact printed width, so allow a
 * little slack, and let a one-line heading or label run on into empty space
 * rather than wrap onto whatever is underneath.
 */
export function textBox(block: TextBlock, page: PageState): { x: number; width: number } {
  if (block.isNew) return { x: block.x, width: block.width };
  const slack = block.fontSize * 0.35;
  const x = block.align === "center" ? block.x - slack / 2 : block.align === "right" ? block.x - slack : block.x;
  const width = block.width + slack;
  if (!isSingleLine(block) || block.text.includes("\n")) return { x, width };

  const margin = Math.min(24, page.width * 0.04);
  const gap = block.fontSize * 0.5;
  let left = Math.min(margin, block.x);
  let right = Math.max(page.width - margin, block.x + block.width);
  for (const other of page.blocks) {
    if (other.id === block.id || !other.text.trim()) continue;
    // Only neighbours on the same row are in the way.
    if (other.y + other.height <= block.y + block.height * 0.3) continue;
    if (other.y >= block.y + block.height * 0.7) continue;
    if (other.x >= block.x + block.width - 1) right = Math.min(right, other.x - gap);
    else if (other.x + other.width <= block.x + 1) left = Math.max(left, other.x + other.width + gap);
  }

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

export type PlacedLine = { text: string; x: number; baseline: number; width: number };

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
  return wrapText(text, box.width, measure).map((value, index) => {
    const width = measure(value);
    const spare = box.width - width;
    const offset = block.align === "center" ? spare / 2 : block.align === "right" ? spare : 0;
    return { text: value, x: box.x + offset, baseline: first + index * block.fontSize * block.lineHeight, width };
  });
}
