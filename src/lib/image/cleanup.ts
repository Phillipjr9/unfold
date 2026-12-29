/**
 * What the editor and the exports share for changed text on a page image.
 * Text read from a picture is redrawn by `compose.ts`; this covers the rest.
 */
import { eraseRegions, type Rgb } from "./erase";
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

const median = (values: number[]): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

/**
 * The paper around a box and the ink inside it, sampled from the picture
 * itself: paper is the middle colour of the ring just outside the box, ink
 * the core of what inside stands farthest from that paper. On a patterned
 * or photographed page these local colours are what a cover must match —
 * a block's single sampled background is not.
 */
export function sampleInkPaper(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): { paper: Rgb; ink: Rgb } | null {
  const { width: canvasWidth, height: canvasHeight } = context.canvas;
  const ring = 6;
  const x0 = Math.max(0, Math.floor(x) - ring);
  const y0 = Math.max(0, Math.floor(y) - ring);
  const x1 = Math.min(canvasWidth, Math.ceil(x + width) + ring);
  const y1 = Math.min(canvasHeight, Math.ceil(y + height) + ring);
  if (x1 <= x0 || y1 <= y0) return null;
  let data: Uint8ClampedArray;
  try {
    data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  } catch {
    return null;
  }
  const columns = x1 - x0;
  const ix0 = Math.floor(x) - x0;
  const iy0 = Math.floor(y) - y0;
  const ix1 = Math.ceil(x + width) - x0;
  const iy1 = Math.ceil(y + height) - y0;
  const around: Rgb[] = [];
  const inside: Rgb[] = [];
  for (let row = 0; row < y1 - y0; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const at = (row * columns + col) * 4;
      const color: Rgb = [data[at], data[at + 1], data[at + 2]];
      if (col >= ix0 && col < ix1 && row >= iy0 && row < iy1) inside.push(color);
      else around.push(color);
    }
  }
  const luminance = (c: Rgb) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  // Paper is the dominant coarse colour on the ring's majority-luminance
  // side. A plain mode or median lets the concentrated black of neighbouring
  // glyphs just outside a tight-lined box outvote a diffuse patterned paper
  // — inverting paper and ink, filling the cover with ink colour and setting
  // the new words in paper colour.
  const sortedLuminance = around.map(luminance).sort((a, b) => a - b);
  const split = sortedLuminance[sortedLuminance.length >> 1] ?? 128;
  const side = around.filter((c) => (split >= 128 ? luminance(c) >= split : luminance(c) <= split));
  const pool = side.length ? side : around;
  const buckets = new Map<number, { sum: Rgb; count: number }>();
  for (const color of pool) {
    const key = ((color[0] >> 5) << 10) | ((color[1] >> 5) << 5) | (color[2] >> 5);
    const bucket = buckets.get(key) ?? { sum: [0, 0, 0] as Rgb, count: 0 };
    bucket.sum = [bucket.sum[0] + color[0], bucket.sum[1] + color[1], bucket.sum[2] + color[2]];
    bucket.count += 1;
    buckets.set(key, bucket);
  }
  const common = [...buckets.values()].sort((a, b) => b.count - a.count)[0];
  const paper: Rgb = common
    ? [common.sum[0] / common.count, common.sum[1] / common.count, common.sum[2] / common.count]
    : [255, 255, 255];
  // Ink is the extreme decile inside, away from the paper's side of light.
  const lightPaper = luminance(paper) >= 128;
  const byLuminance = [...inside].sort((a, b) => (lightPaper ? luminance(a) - luminance(b) : luminance(b) - luminance(a)));
  const extreme = byLuminance.slice(0, Math.max(1, Math.floor(byLuminance.length * 0.1)));
  const distance = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const sampledInk: Rgb = extreme.length
    ? [0, 1, 2].map((c) => median(extreme.map((color) => color[c]))) as Rgb
    : lightPaper ? [20, 20, 20] : [235, 235, 235];
  const ink: Rgb =
    distance(sampledInk, paper) >= 40 ? sampledInk : lightPaper ? [20, 20, 20] : [235, 235, 235];
  return { paper, ink };
}

/**
 * Blocks whose sampled colours the picture itself disagrees with, corrected
 * from the picture. Sampling at import can invert paper and ink on patterned
 * pages (see `colorsOf` in import.ts) — black paper, white ink — and projects
 * imported before that was fixed carry the inversion in storage: erasures
 * then fill with ink colour and redrawn words come back in paper colour.
 * Where the picture in hand (scaled by `sx`/`sy`) strongly disagrees with a
 * block's stored paper or ink, the picture wins; agreeing colours are kept.
 */
export function repairedBlocks(
  context: CanvasRenderingContext2D,
  page: PageState,
  sx: number,
  sy: number,
): TextBlock[] {
  const distance = (a: readonly number[], b: readonly number[]) =>
    Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const css = (c: Rgb) => `rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])})`;
  return page.blocks.map((block) => {
    if (block.isNew || block.width < 4 || block.height < 4) return block;
    const sampled = sampleInkPaper(context, block.x * sx, block.y * sy, block.width * sx, block.height * sy);
    if (!sampled) return block;
    const background =
      distance(sampled.paper, rgb(block.background)) > 140 ? css(sampled.paper) : block.background;
    const color = distance(sampled.ink, rgb(block.color)) > 140 ? css(sampled.ink) : block.color;
    const original =
      block.original && distance(sampled.ink, rgb(block.original.color)) > 140
        ? { ...block.original, color: css(sampled.ink) }
        : block.original;
    return background === block.background && color === block.color && original === block.original
      ? block
      : { ...block, background, color, original };
  });
}

/**
 * A cover trimmed so it never paints over a neighbouring block: a changed
 * surname must not take the top off the line below it. Covers wholly inside
 * their own block keep their reach; null when trimming leaves nothing.
 */
export function clampCover(cover: Rect, blocks: TextBlock[]): Rect | null {
  let top = cover.y;
  let bottom = cover.y + cover.height;
  const centre = cover.y + cover.height / 2;
  for (const block of blocks) {
    if (cover.x >= block.x + block.width || cover.x + cover.width <= block.x) continue;
    // A cover belonging to this block keeps its reach within it, however far
    // its padding spills past the block's own edges.
    if (centre >= block.y && centre <= block.y + block.height) continue;
    const blockBottom = block.y + block.height;
    if (blockBottom <= cover.y || block.y >= bottom) continue;
    if (block.y + block.height / 2 < centre) top = Math.max(top, blockBottom);
    else bottom = Math.min(bottom, block.y);
  }
  const height = bottom - top;
  return height >= 2 ? { ...cover, y: top, height } : null;
}

/**
 * Paint out where words were printed, a little past them. The old words are
 * taken out with the same texture erasure the exports use for picture text,
 * ink and paper sampled around each cover from the page itself — so on a
 * wash, a pattern or a photograph the cover continues what is around it
 * instead of announcing itself as a flat rectangle, and no neighbouring
 * line's edges are stretched across it as ghosts.
 */
export function paintCovers(context: CanvasRenderingContext2D, page: PageState, covers: Array<Rect & { color: string }>): void {
  const { width, height } = context.canvas;
  const sx = width / page.width;
  const sy = height / page.height;
  for (const raw of covers) {
    const cover = clampCover(raw, page.blocks);
    if (!cover) continue;
    const left = Math.max(0, Math.floor(cover.x * sx));
    const top = Math.max(0, Math.floor(cover.y * sy));
    const right = Math.min(width, Math.ceil((cover.x + cover.width) * sx));
    const bottom = Math.min(height, Math.ceil((cover.y + cover.height) * sy));
    const w = right - left;
    const h = bottom - top;
    if (w < 1 || h < 1) continue;
    let erased = false;
    if (w >= 3 && h >= 3) {
      const sampled = sampleInkPaper(context, left, top, w, h);
      if (sampled) {
        try {
          // On a picture the paper may be patterned: take out the ink only,
          // and leave the pattern standing (see `eraseRegions`).
          const onlyInk = page.pictured || page.blocks.some((block) => block.ocr);
          eraseRegions(context, [{ x: left, y: top, width: w, height: h, ink: sampled.ink, paper: sampled.paper, ...(onlyInk ? { onlyInk: true } : {}) }]);
          erased = true;
        } catch {
          erased = false;
        }
      }
    }
    if (!erased) {
      context.fillStyle = normalizeHexColor(raw.color, "#ffffff");
      context.fillRect(left, top, w, h);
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
