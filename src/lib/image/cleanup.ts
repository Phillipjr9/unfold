/**
 * What the editor and the exports share for changed text on a page image.
 * Text read from a picture is redrawn by `compose.ts`; this covers the rest.
 */
import type { Rect } from "@/lib/fonts/layout";
import { normalizeHexColor } from "@/lib/format";
import type { PageState, TextBlock } from "@/lib/types";

/** A colour as its three parts, 0–255. */
const rgb = (hex: string): readonly [number, number, number] => {
  const value = Number.parseInt(normalizeHexColor(hex, "#ffffff").slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

/** Blocks whose printed words have to go. */
export function changedBlocks(page: PageState): TextBlock[] {
  return page.blocks.filter((block) => block.edited && !block.isNew);
}

/**
 * Paint out where words were printed, a little past them. A cover's colour is
 * what is there beside the words: flat, it fills the cover. Where the colour
 * changes across the page, as a wash or a photograph behind the words does,
 * the cover is filled by stretching the page's own look around it, so nothing
 * shows where the old words were.
 */
export function paintCovers(context: CanvasRenderingContext2D, page: PageState, covers: Array<Rect & { color: string }>): void {
  const { width, height } = context.canvas;
  const sx = width / page.width;
  const sy = height / page.height;
  const patch = document.createElement("canvas");
  patch.width = 1;
  patch.height = 1;
  const small = patch.getContext("2d")!;
  const distance = (a: ArrayLike<number>, at: number, b: ArrayLike<number>, from: number) =>
    Math.abs(a[at] - b[from]) + Math.abs(a[at + 1] - b[from + 1]) + Math.abs(a[at + 2] - b[from + 2]);
  for (const cover of covers) {
    const x = cover.x * sx;
    const y = cover.y * sy;
    const w = cover.width * sx;
    const h = cover.height * sy;
    const left = Math.max(0, Math.floor(x));
    const top = Math.max(0, Math.floor(y));
    const right = Math.min(width, Math.ceil(x + w));
    const bottom = Math.min(height, Math.ceil(y + h));
    const paper = rgb(cover.color);
    let lifted = false;
    if (right - left > 2 && bottom - top > 2) {
      const across = right - left;
      const down = bottom - top;
      const reach = Math.max(2, Math.round(across * 0.12), Math.round(down * 0.25));
      const x0 = Math.max(0, left - reach);
      const x1 = Math.min(width, right + reach);
      const y0 = Math.max(0, top - 3);
      const y1 = Math.min(height, bottom + 3);
      const band = context.getImageData(x0, y0, x1 - x0, y1 - y0);
      const pixels = band.data;
      const columns = band.width;
      const rows = band.height;
      // A column `by` pixels outside the cover on its left (-1) or right (+1) side.
      const outside = (side: -1 | 1) => (side < 0 ? left - x0 : right - x0 - 1);
      const level = Math.floor((top - y0 + bottom - y0) / 2);
      const column = (at: number) => (row: number) => (row * columns + at) * 4;
      const l = column(outside(-1));
      const r = column(outside(1));
      const lo = column(Math.max(0, outside(-1) - Math.max(2, Math.round(reach / 2))));
      const ro = column(Math.min(columns - 1, outside(1) + Math.max(2, Math.round(reach / 2))));
      // Flat behind the words: each side's column is one colour all down, level with the cover and just past it.
      const flat = [0.2, 0.5, 0.8].every((share) => {
        const row = Math.round(top - y0 + (bottom - top) * share);
        return distance(pixels, l(row), pixels, l(level)) <= 24 && distance(pixels, r(row), pixels, r(level)) <= 24;
      });
      const same = distance(pixels, l(level), pixels, r(level)) <= 24 && distance(pixels, l(level), paper, 0) <= 30;
      if (!same) {
        const differs = flat || (distance(pixels, lo(level), pixels, l(level)) <= 24 && distance(pixels, ro(level), pixels, r(level)) <= 24);
        // Flat on both sides and alike: a panel or a border's paper, not their colour, so left as it is.
        if (differs) {
          // The page's own colours on both sides, carried across from one to the other.
          const a = [pixels[l(level)], pixels[l(level) + 1], pixels[l(level) + 2]];
          const b = [pixels[r(level)], pixels[r(level) + 1], pixels[r(level) + 2]];
          const out = context.createImageData(across, down);
          for (let row = 0; row < down; row += 1) {
            for (let px = 0; px < across; px += 1) {
              const share = across > 1 ? px / (across - 1) : 0.5;
              const at = (row * across + px) * 4;
              for (let c = 0; c < 3; c += 1) out.data[at + c] = a[c] + (b[c] - a[c]) * share;
              out.data[at + 3] = 255;
            }
          }
          patch.width = across;
          patch.height = down;
          small.putImageData(out, 0, 0);
          context.drawImage(patch, left, top);
          lifted = true;
        } else {
          // Not flat: rows just above and just below, stretched across the cover.
          const upper = Math.max(0, top - 3);
          const lower = Math.min(height - 1, bottom + 2);
          const above = context.getImageData(left, upper, across, 1).data;
          const below = context.getImageData(left, lower, across, 1).data;
          {
            const out = context.createImageData(across, down);
            for (let row = 0; row < down; row += 1) {
              const share = down > 1 ? row / (down - 1) : 0.5;
              for (let px = 0; px < across; px += 1) {
                const at = (row * across + px) * 4;
                for (let c = 0; c < 3; c += 1) out.data[at + c] = above[px * 4 + c] + (below[px * 4 + c] - above[px * 4 + c]) * share;
                out.data[at + 3] = 255;
              }
            }
            patch.width = across;
            patch.height = down;
            small.putImageData(out, 0, 0);
            context.drawImage(patch, left, top);
            lifted = true;
          }
        }
      }
    }
    if (!lifted) {
      context.fillStyle = normalizeHexColor(cover.color, "#ffffff");
      context.fillRect(x, y, w, h);
    }
  }
}

/**
 * Paint out printed lines of a page of a PDF's own text, where new words have
 * taken room from what follows. What was printed there goes; what follows
 * keeps the room made for it, as in the saved PDF, where these lines are set
 * again as text.
 */
export function erasePrinted(context: CanvasRenderingContext2D, covers: Array<Rect & { color: string }>): void {
  const { width, height } = context.canvas;
  const patch = document.createElement("canvas");
  for (const cover of covers) {
    const x = Math.max(0, Math.floor(cover.x));
    const y = Math.max(0, Math.floor(cover.y));
    const w = Math.min(width, Math.ceil(cover.x + cover.width)) - x;
    const h = Math.min(height, Math.ceil(cover.y + cover.height)) - y;
    if (w < 1 || h < 1) continue;
    const upper = Math.max(0, y - 2);
    const lower = Math.min(height - 1, y + h + 1);
    const above = context.getImageData(x, upper, w, 1).data;
    const below = context.getImageData(x, lower, w, 1).data;
    const out = context.createImageData(w, h);
    for (let row = 0; row < h; row += 1) {
      const share = h > 1 ? row / (h - 1) : 0.5;
      for (let px = 0; px < w; px += 1) {
        const at = (row * w + px) * 4;
        for (let c = 0; c < 3; c += 1) out.data[at + c] = above[px * 4 + c] + (below[px * 4 + c] - above[px * 4 + c]) * share;
        out.data[at + 3] = 255;
      }
    }
    patch.width = w;
    patch.height = h;
    patch.getContext("2d")!.putImageData(out, 0, 0);
    context.drawImage(patch, x, y);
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
