"use client";

/**
 * Save an edited page as a picture: the original at full size, changed words
 * replaced, and everything else left as it was.
 */
import { barsOf, growthsOf, layoutRetyped, piecesOf, placeLines, retypedBlocks, type Layout } from "@/lib/fonts/layout";
import { resolveFont } from "@/lib/fonts/resolve";
import type { ExportInput } from "@/lib/pdf/export";
import type { PageState, TextBlock } from "@/lib/types";
import { canvasFrom, jpegQuality, loadImage } from "./cleanup";
import { canvasFont, composePicture, loadFonts } from "./compose";
import { decodePicture, drawBitmap } from "./import";
import { shiftedLayout } from "./reflow";

/** A changed or added block, wrapped and placed with its font. */
async function setText(context: CanvasRenderingContext2D, block: TextBlock, page: PageState, input: ExportInput) {
  const value = block.text.trim();
  const resolved = resolveFont(block, value || block.originalText, input.fonts ?? []);
  await loadFonts(resolved, value || block.originalText);

  // Work in page points; the canvas is scaled to the picture.
  const size = block.fontSize;
  const spacing = (block.letterSpacing ?? 0) * size;
  const font = canvasFont(resolved, 100);
  context.font = font;
  context.fontKerning = "normal";
  const probe = context.measureText("Hg");
  const metrics = {
    ascent: (probe.fontBoundingBoxAscent ?? 90) / 100,
    descent: (probe.fontBoundingBoxDescent ?? 23) / 100,
  };
  const measure = (text: string) => {
    context.font = font;
    return (context.measureText(text).width * size) / 100 + spacing * [...text].length;
  };
  // Added text just wraps. The PDF's own is placed with its neighbours, by `layoutRetyped`.
  const lines = value && (block.isNew || block.ocr) ? placeLines(block, page, value, measure, metrics) : [];
  const layout: Layout = { lines, kept: [], covers: [] };
  return { font, size, text: value, measure, metrics, layout };
}

function drawText(context: CanvasRenderingContext2D, block: TextBlock, set: Awaited<ReturnType<typeof setText>>): void {
  context.textBaseline = "alphabetic";
  context.fontKerning = "normal";
  const fill = (bar: ReturnType<typeof barsOf>[number]) => {
    context.fillStyle = bar.color;
    context.fillRect(bar.x, bar.y, bar.width, bar.height);
  };
  for (const line of set.layout.lines) {
    barsOf(line, set.size, "under").forEach(fill);
    context.fillStyle = line.mark?.color ?? block.color;
    for (const piece of piecesOf(line, set.measure)) {
      context.save();
      context.font = set.font;
      context.translate(piece.x, line.baseline);
      context.scale(set.size / 100, set.size / 100);
      if (!block.letterSpacing) {
        context.fillText(piece.text, 0, 0);
      } else {
        let cursor = 0;
        for (const char of piece.text) {
          context.fillText(char, cursor, 0);
          cursor += context.measureText(char).width + block.letterSpacing * 100;
        }
      }
      context.restore();
    }
    barsOf(line, set.size, "over").forEach(fill);
  }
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
  // The PDF's own changed words are placed first, to know what to paint out.
  const typed = new Map<string, Awaited<ReturnType<typeof setText>>>();
  for (const block of retypedBlocks(page)) typed.set(block.id, await setText(context, block, page, input));
  for (const [id, layout] of layoutRetyped(page, (block) => typed.get(block.id)!)) typed.get(id)!.layout = layout;
  let composed = new Map<string, unknown>();
  if (page.sourcePageIndex !== null) {
    const covers = page.blocks.flatMap((block) =>
      (typed.get(block.id)?.layout.covers ?? []).map((cover) => ({ ...cover, color: block.background })),
    );
    const grown = growthsOf(page, new Map([...typed].map(([id, set]) => [id, set.layout])));
    const result = await composePicture(context, page, input.fonts ?? [], { covers, grown });
    composed = result.composed;
    for (const block of page.blocks) {
      const set = typed.get(block.id);
      if (set) set.layout = shiftedLayout(result.shifts, block, set.layout);
    }
  }
  context.scale(canvas.width / page.width, canvas.height / page.height);

  for (const block of page.blocks) {
    // Text read from a picture, and text set in its lettering, is drawn already.
    if (composed.has(block.id) || (!block.isNew && !block.edited && !typed.has(block.id))) continue;
    drawText(context, block, typed.get(block.id) ?? (await setText(context, block, page, input)));
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, format === "png" ? "image/png" : "image/jpeg", jpegQuality(canvas)),
  );
  if (!blob) throw new Error("This browser couldn’t save the picture.");
  // The browser fills in missing letters from device fonts, so nothing is lost.
  return { blob, simplified: 0 };
}
