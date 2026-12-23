/**
 * What the editor and the exports share for changed text on a page image.
 * Text read from a picture is redrawn by `compose.ts`; this covers the rest.
 */
import { coverBleed, normalizeHexColor } from "@/lib/format";
import type { PageState, TextBlock } from "@/lib/types";

/** Blocks whose printed words have to go. */
export function changedBlocks(page: PageState): TextBlock[] {
  return page.blocks.filter((block) => block.edited && !block.isNew);
}

/** Rendered PDF text sits on flat colour, which was sampled on import. */
export function coverChangedBlocks(context: CanvasRenderingContext2D, page: PageState): void {
  const sx = context.canvas.width / page.width;
  const sy = context.canvas.height / page.height;
  for (const block of changedBlocks(page)) {
    if (block.ocr) continue;
    const bleed = coverBleed(block);
    context.fillStyle = normalizeHexColor(block.background, "#ffffff");
    context.fillRect(
      (block.x - bleed.x) * sx,
      (block.y - bleed.top) * sy,
      (block.width + bleed.x * 2) * sx,
      (block.height + bleed.top + bleed.bottom) * sy,
    );
  }
}

export async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

export function canvasFrom(image: HTMLImageElement | HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  canvas.height = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser couldn’t prepare the page image.");
  context.drawImage(image, 0, 0);
  return canvas;
}
