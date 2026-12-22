"use client";

/**
 * Save an edited page as a picture: the original at full size, changed words
 * painted out, and the new text drawn in the matched font.
 */
import { placeLines } from "@/lib/fonts/layout";
import { loadLibraryFace } from "@/lib/fonts/library";
import { resolveFont, type ResolvedFont } from "@/lib/fonts/resolve";
import type { ExportInput } from "@/lib/pdf/export";
import type { PageState, TextBlock } from "@/lib/types";
import { canvasFrom, eraseChangedBlocks, loadImage } from "./cleanup";
import { decodePicture, drawBitmap } from "./import";

/** Canvas text doesn't wait for fonts, so load them before drawing. */
export async function loadFonts(resolved: ResolvedFont, text: string): Promise<void> {
  await Promise.all(
    resolved.faces.map(async (face) => {
      if (face.type === "library") await loadLibraryFace(face.family, face.weight, face.italic, text);
      else if (face.type === "document") {
        await document.fonts.load(`${resolved.italic ? "italic " : ""}${resolved.weight} 40px "${face.font.cssName}"`, text);
      }
    }),
  );
}

export function canvasFont(resolved: ResolvedFont, size: number): string {
  return `${resolved.italic ? "italic " : ""}${resolved.weight} ${size}px ${resolved.css}`;
}

async function drawBlock(
  context: CanvasRenderingContext2D,
  block: TextBlock,
  page: PageState,
  input: ExportInput,
): Promise<number> {
  const value = block.text.trim();
  if (!value) return 0;
  const resolved = resolveFont(block, value, input.fonts ?? []);
  await loadFonts(resolved, value);

  // Work in page points; the canvas is scaled to the picture.
  const size = block.fontSize;
  const spacing = (block.letterSpacing ?? 0) * size;
  context.font = canvasFont(resolved, 100);
  context.fontKerning = "normal";
  const probe = context.measureText("Hg");
  const metrics = {
    ascent: (probe.fontBoundingBoxAscent ?? 90) / 100,
    descent: (probe.fontBoundingBoxDescent ?? 23) / 100,
  };
  const measure = (text: string) => (context.measureText(text).width * size) / 100 + spacing * [...text].length;
  const lines = placeLines(block, page, value, measure, metrics);

  context.fillStyle = block.color;
  context.textBaseline = "alphabetic";
  for (const line of lines) {
    context.save();
    context.translate(line.x, line.baseline);
    context.scale(size / 100, size / 100);
    if (spacing === 0) {
      context.fillText(line.text, 0, 0);
    } else {
      let cursor = 0;
      for (const char of line.text) {
        context.fillText(char, cursor, 0);
        cursor += context.measureText(char).width + (block.letterSpacing ?? 0) * 100;
      }
    }
    context.restore();
  }
  // The browser fills in missing letters from device fonts, so nothing is lost.
  return 0;
}

export async function renderPicture(
  input: ExportInput,
  page: PageState,
  format: "jpg" | "png",
): Promise<{ blob: Blob; simplified: number }> {
  const picture = input.sourceType !== undefined && input.sourceType !== "application/pdf";
  let canvas: HTMLCanvasElement;
  if (page.sourcePageIndex !== null && picture && input.source) {
    const bitmap = await decodePicture(input.source, input.sourceType as string);
    canvas = drawBitmap(bitmap, 1);
    bitmap.close();
  } else if (page.sourcePageIndex !== null) {
    const rendered = input.images[page.sourcePageIndex];
    if (!rendered) throw new Error("The page isn’t ready yet. Give it a second and try again.");
    canvas = canvasFrom(await loadImage(rendered));
  } else {
    canvas = document.createElement("canvas");
    canvas.width = Math.round(page.width * 2);
    canvas.height = Math.round(page.height * 2);
    const blank = canvas.getContext("2d")!;
    blank.fillStyle = page.background;
    blank.fillRect(0, 0, canvas.width, canvas.height);
  }

  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  if (page.sourcePageIndex !== null) eraseChangedBlocks(context, page);
  context.scale(canvas.width / page.width, canvas.height / page.height);

  let simplified = 0;
  for (const block of page.blocks) {
    if (!block.isNew && !block.edited) continue;
    simplified += await drawBlock(context, block, page, input);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, format === "png" ? "image/png" : "image/jpeg", 0.95),
  );
  if (!blob) throw new Error("This browser couldn’t save the picture.");
  return { blob, simplified };
}
