/**
 * What the editor and the exports share for changed text on a page image.
 * Text read from a picture is redrawn by `compose.ts`; this covers the rest.
 */
import type { Rect } from "@/lib/fonts/layout";
import { normalizeHexColor } from "@/lib/format";
import type { PageState, TextBlock } from "@/lib/types";

/** Blocks whose printed words have to go. */
export function changedBlocks(page: PageState): TextBlock[] {
  return page.blocks.filter((block) => block.edited && !block.isNew);
}

/** Rendered PDF text sits on flat colour, which was sampled on import. */
export function paintCovers(context: CanvasRenderingContext2D, page: PageState, covers: Array<Rect & { color: string }>): void {
  const sx = context.canvas.width / page.width;
  const sy = context.canvas.height / page.height;
  for (const cover of covers) {
    context.fillStyle = normalizeHexColor(cover.color, "#ffffff");
    context.fillRect(cover.x * sx, cover.y * sy, cover.width * sx, cover.height * sy);
  }
}

export async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

/**
 * How to save a page as JPEG. In a small picture, the colour of a thin stroke
 * is lost if colour is stored more coarsely than light; a large photo has none
 * that thin, and would only be made heavier.
 */
export const jpegQuality = (canvas: HTMLCanvasElement) => (canvas.width * canvas.height <= 4_000_000 ? 1 : 0.95);

export function canvasFrom(image: HTMLImageElement | HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  canvas.height = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser couldn’t prepare the page image.");
  context.drawImage(image, 0, 0);
  return canvas;
}
