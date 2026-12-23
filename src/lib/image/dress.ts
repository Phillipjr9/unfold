/**
 * The underlines, highlights and word colours of a picture's text, when it
 * changes: taken off the printed lines and put back under whatever is set
 * there now.
 */
import { marksFor, type Mark } from "@/lib/fonts/layout";
import { normalizeHexColor } from "@/lib/format";
import type { PageState, TextBlock, TextLine } from "@/lib/types";
import { unprint } from "./bars";
import type { Placed } from "./compose";
import type { Rgb } from "./erase";

type Rule = Mark["rules"][number];

/** A bar or highlight to draw, from a point on the baseline, in page points. */
export type Bar = { x: number; baseline: number; width: number; rule: Rule };

const isFill = (rule: Rule) => rule.bottom - rule.top > 0.4;
const alike = (a: string, b: string) => rgb(a).reduce((sum, value, c) => sum + Math.abs(value - rgb(b)[c]), 0) < 100;

function rgb(hex: string): Rgb {
  const value = normalizeHexColor(hex, "#000000").slice(1);
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

/** Take the bars and highlights off some printed lines, on a canvas holding the picture. */
export function undress(context: CanvasRenderingContext2D, page: PageState, block: TextBlock, lines: TextLine[]): void {
  const canvas = context.canvas;
  const sx = canvas.width / page.width;
  const sy = canvas.height / page.height;
  const size = (block.original?.fontSize ?? block.fontSize) * sy;
  const slope = Math.tan(((block.angle ?? 0) * Math.PI) / 180);
  const ink = rgb(block.original?.color ?? block.color);
  const paper = rgb(block.background);
  for (const line of lines) {
    for (const rule of line.rules ?? []) {
      /** The line's baseline at a column of the picture. */
      const baseline = (column: number) => (line.baseline + slope * (column / sx - line.x)) * sy;
      const ends = [rule.from * sx, rule.to * sx].map(baseline);
      const x = Math.max(0, Math.floor(rule.from * sx) - 1);
      const y = Math.max(0, Math.floor(Math.min(...ends) + rule.top * size) - 3);
      const width = Math.min(canvas.width, Math.ceil(rule.to * sx) + 1) - x;
      const height = Math.min(canvas.height, Math.ceil(Math.max(...ends) + rule.bottom * size) + 3) - y;
      if (width < 1 || height < 1) continue;
      const image = context.getImageData(x, y, width, height);
      unprint(
        image,
        {
          x0: rule.from * sx - x,
          x1: rule.to * sx - x,
          top: (column) => baseline(column + x) + rule.top * size - y,
          bottom: (column) => baseline(column + x) + rule.bottom * size - y,
          fill: isFill(rule) ? rgb(rule.color) : undefined,
        },
        ink,
        paper,
      );
      context.putImageData(image, x, y);
    }
  }
}

/** Colour the new words like the printed ones, and say where their bars go. */
export function dress(
  block: TextBlock,
  placed: Placed[],
  measure: (text: string) => { advance: number; left: number; right: number },
): { placed: Placed[]; bars: Bar[] } {
  const text = block.text.trim();
  const marks = marksFor(block, text, (value) => measure(value).advance);
  if (!marks) return { placed, bars: [] };

  // Which word each character belongs to: a hyphen may have split one in two.
  const words = text.match(/\S+/g) ?? [];
  const letters = words.join("");
  const owners = words.flatMap((word, index) => Array<number>(word.length).fill(index));
  let at = 0;
  const markFor = (word: string) => {
    const mark = marks[owners[Math.min(at, owners.length - 1)]];
    at += letters.startsWith(word, at) ? word.length : word.length - 1;
    return mark;
  };

  const slope = Math.tan(((block.angle ?? 0) * Math.PI) / 180);
  const result: Placed[] = [];
  const bars: Bar[] = [];
  // Bars still running, which the next word of the row may carry on.
  let running = new Map<string, Bar>();
  let last: Placed | undefined;
  for (const piece of placed) {
    const level = last && last.baseline + slope * (piece.x - last.x);
    if (level === undefined || piece.x < last!.x || Math.abs(piece.baseline - level) > block.fontSize * 0.5) running = new Map();
    last = piece;

    // Where each word's pen goes and where its ink runs.
    const parts = [...piece.text.matchAll(/\S+/g)].map((match) => {
      const mark = markFor(match[0]);
      const span = { from: match.index, to: match.index + match[0].length, mark };
      // Printed words are placed by their ink already, one to a piece.
      if (!piece.typeset) return { ...span, pen: piece.x, left: piece.x, right: piece.x + piece.width };
      const word = measure(match[0]);
      const pen = piece.x + measure(piece.text.slice(0, span.to)).right - word.right;
      return { ...span, pen, left: pen - word.left, right: pen + word.right };
    });

    for (const part of parts) {
      const next = new Map<string, Bar>();
      // A line left as printed still has its own.
      for (const rule of piece.printed ? [] : (part.mark?.rules ?? [])) {
        // The same bar measured twice may differ a little in colour.
        const key = `${isFill(rule)} ${Math.round(rule.top * 5)}`;
        let bar = running.get(key);
        if (bar && alike(bar.rule.color, rule.color)) bar.width = part.right - bar.x;
        else bars.push((bar = { x: part.left, baseline: piece.baseline + slope * (part.left - piece.x), width: part.right - part.left, rule }));
        next.set(key, bar);
      }
      running = next;
    }

    // Set apart the words of different colours.
    const runs: Array<{ from: number; to: number; x: number; end: number; color?: string }> = [];
    for (const part of parts) {
      const run = runs[runs.length - 1];
      if (run && run.color === part.mark?.color) {
        run.to = part.to;
        run.end = part.right;
      } else {
        runs.push({ from: part.from, to: part.to, x: part.pen, end: part.right, color: part.mark?.color });
      }
    }
    if (runs.length < 2) result.push({ ...piece, color: runs[0]?.color });
    else {
      for (const run of runs) {
        const baseline = piece.baseline + slope * (run.x - piece.x);
        result.push({ ...piece, text: piece.text.slice(run.from, run.to), x: run.x, baseline, width: run.end - run.x, color: run.color });
      }
    }
  }
  return { placed: result, bars };
}

/** Draw bars on a canvas whose units are page points; highlights let the words show. */
export function paintBars(context: CanvasRenderingContext2D, block: TextBlock, bars: Bar[]): void {
  const angle = ((block.angle ?? 0) * Math.PI) / 180;
  // Highlights first, so an underline crossing one stays on top.
  for (const bar of [...bars].sort((a, b) => Number(isFill(b.rule)) - Number(isFill(a.rule)))) {
    context.save();
    if (isFill(bar.rule)) context.globalCompositeOperation = "multiply";
    context.fillStyle = bar.rule.color;
    context.translate(bar.x, bar.baseline);
    context.rotate(angle);
    context.fillRect(0, bar.rule.top * block.fontSize, bar.width / Math.cos(angle), (bar.rule.bottom - bar.rule.top) * block.fontSize);
    context.restore();
  }
}
