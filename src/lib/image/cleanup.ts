/**
 * Paint the original words of changed blocks out of a page picture. The editor
 * and both exports share this, so the screen matches the file.
 */
import { coverBleed, normalizeHexColor } from "@/lib/format";
import type { PageState, TextBlock } from "@/lib/types";
import { eraseRegions, type EraseRegion, type Rgb } from "./erase";

function rgb(hex: string): Rgb {
  const value = normalizeHexColor(hex, "#000000").slice(1);
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

/** Blocks whose printed words have to go. */
export function changedBlocks(page: PageState): TextBlock[] {
  return page.blocks.filter((block) => block.edited && !block.isNew);
}

function regionsFor(block: TextBlock): EraseRegion[] {
  const size = block.original?.fontSize ?? block.fontSize;
  const pad = Math.max(1, size * 0.14);
  const ink = rgb(block.original?.color ?? block.color);
  const paper = rgb(block.background);
  const lines: NonNullable<TextBlock["lines"]> = block.lines ?? [
    { text: "", x: block.x, width: block.width, baseline: block.y + size },
  ];
  return lines.map((line) => {
    const top = line.top ?? line.baseline - size * 0.95;
    const height = line.height ?? size * 1.25;
    return {
      x: line.x - pad,
      y: top - pad,
      width: line.width + pad * 2,
      height: height + pad * 2,
      ink,
      paper,
    };
  });
}

/** Draws on a canvas holding the page picture at any resolution. */
export function eraseChangedBlocks(context: CanvasRenderingContext2D, page: PageState): void {
  const sx = context.canvas.width / page.width;
  const sy = context.canvas.height / page.height;
  const changed = changedBlocks(page);

  // Pictures are rebuilt from the surrounding pixels.
  eraseRegions(
    context,
    changed
      .filter((block) => block.ocr)
      .flatMap(regionsFor)
      .map((region) => ({
        ...region,
        x: region.x * sx,
        y: region.y * sy,
        width: region.width * sx,
        height: region.height * sy,
      })),
  );

  // Rendered PDF text sits on flat colour, which was sampled on import.
  for (const block of changed) {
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
