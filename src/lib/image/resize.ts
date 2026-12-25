"use client";

/**
 * The size for a picture's words when their font changes. The size read from a
 * picture belongs to the face it was matched to; the same number in another
 * face can stand much taller or shorter, or no longer fit where it was.
 */
import type { DocumentFont } from "@/lib/fonts/document";
import { textBox } from "@/lib/fonts/layout";
import { resolveFont, type FontChoice } from "@/lib/fonts/resolve";
import type { PageState, TextBlock } from "@/lib/types";
import { canvasFont, loadFonts } from "./compose";

/** How tall a face's capitals and small letters stand, per em. */
async function heightsOf(choice: FontChoice, fonts: DocumentFont[]) {
  const resolved = resolveFont(choice, "EHITxvuz", fonts);
  await loadFonts(resolved, "EHITxvuz");
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = canvasFont(resolved, 1000);
  // The middle of a few, since one letter may have a flourish.
  const height = (letters: string) => {
    const all = [...letters].map((letter) => context.measureText(letter).actualBoundingBoxAscent).sort((a, b) => a - b);
    return (all[1] + all[2]) / 2;
  };
  return { cap: height("EHIT"), small: height("xvuz") };
}

/** `size`, shrunk until a line of the block (or its longest word, if it wraps) fits. */
async function fitted(page: PageState, block: TextBlock, size: number, fonts: DocumentFont[]) {
  const resolved = resolveFont(block, block.text, fonts);
  await loadFonts(resolved, block.text || " ");
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = canvasFont(resolved, 100);
  const width = (text: string) =>
    (context.measureText(text).width / 100 + (block.letterSpacing ?? 0) * Math.max(0, [...text].length - 1)) * size;
  const text = block.text.trim();
  const wraps = (block.lines?.length ?? 1) > 1 || text.includes("\n");
  const longest = Math.max(0, ...(wraps ? text.split(/\s+/) : [text]).map(width));
  const room = textBox({ ...block, fontSize: size }, page).width;
  return longest > room ? (size * room * 0.995) / longest : size;
}

/**
 * The size `next`, the block with its new font, should take so that its words
 * look as big as they did in `block`. `autoSize` marks a size chosen here, so
 * that the change after it starts again from the print rather than from a size
 * already adjusted.
 */
export async function sizeInFont(
  page: PageState,
  block: TextBlock,
  next: TextBlock,
  fonts: DocumentFont[],
): Promise<number> {
  const printed = block.original;
  if (!printed) return block.fontSize;
  const untouched = block.fontSize === printed.fontSize || block.fontSize === block.autoSize;
  const from = untouched ? { ...block, ...printed } : block;
  // Back in the print's own face, the print's own size is right.
  if (untouched && next.fontFamily === printed.fontFamily && next.docFont === printed.docFont) return printed.fontSize;
  const [was, now] = await Promise.all([heightsOf(from, fonts), heightsOf(next, fonts)]);
  if (!(was.cap > 0 && now.cap > 0 && was.small > 0 && now.small > 0)) return block.fontSize;
  const small = /\p{Ll}/u.test(next.text);
  const ratio = small ? Math.sqrt((was.cap / now.cap) * (was.small / now.small)) : was.cap / now.cap;
  const size = await fitted(page, next, from.fontSize * ratio, fonts);
  return Math.round(Math.min(300, Math.max(4, size)) * 100) / 100;
}
