/**
 * What follows a paragraph moves with its end: when an edit adds lines, the
 * page below is moved down to make room, and when it takes lines away, up.
 * Pixels are only rearranged, never redrawn, and nothing moves unless blank
 * paper can be found to cut along and to take up the difference.
 */
import type { Layout } from "@/lib/fonts/layout";
import type { PageState, TextBlock } from "@/lib/types";

/** Printed text that now ends somewhere else. Distances are page points. */
export type Growth = {
  blocks: TextBlock[];
  /** How much lower it now ends; negative when it ends higher. */
  delta: number;
};

/**
 * A band of the page that moved. `cut` and `end` are heights at the left edge
 * of the page; both follow the tilt of a crooked picture.
 */
export type Shift = { cut: number; end: number; delta: number; slope: number; x0: number; x1: number };

const slopeOf = (block: TextBlock) => Math.tan(((block.angle ?? 0) * Math.PI) / 180);

/** How far something printed at (x, y) has moved. */
export function shiftAt(shifts: Shift[], x: number, y: number): number {
  let at = y;
  for (const shift of shifts) {
    const level = at - shift.slope * x;
    if (x >= shift.x0 && x <= shift.x1 && level >= shift.cut && level < shift.end) at += shift.delta;
  }
  return at - y;
}

/** How far a block has moved, going by where it was printed. */
export function shiftOf(shifts: Shift[], block: TextBlock): number {
  const line = block.lines?.[0];
  const x = line ? line.x + line.width / 2 : block.x + block.width / 2;
  const y = line ? line.baseline + slopeOf(block) * (x - line.x) : block.y + block.fontSize;
  return shiftAt(shifts, x, y);
}

/** Lines as they are `by` further down. */
function lowered<T extends { baseline: number; top?: number }>(lines: T[], by: number): T[] {
  return lines.map((line) => ({ ...line, baseline: line.baseline + by, ...(line.top === undefined ? {} : { top: line.top + by }) }));
}

/** A block, and what was laid out for it, where its part of the page now is. */
export function shiftedBlock(shifts: Shift[], block: TextBlock): TextBlock {
  const by = shiftOf(shifts, block);
  return by ? { ...block, y: block.y + by, lines: block.lines && lowered(block.lines, by) } : block;
}

export function shiftedLayout(shifts: Shift[], block: TextBlock, layout: Layout): Layout {
  const by = shiftOf(shifts, block);
  // Covers are painted before anything moves, so they stay where the words were.
  return by ? { ...layout, lines: lowered(layout.lines, by), kept: lowered(layout.kept, by) } : layout;
}

/** How much lower `baselines` end than the block's printed lines, when that is a line or so. */
export function growthOf(blocks: TextBlock[], baselines: Array<{ x: number; baseline: number }>): Growth | null {
  const slope = slopeOf(blocks[0]);
  const level = (each: { x: number; baseline: number }) => each.baseline - slope * each.x;
  const printed = blocks.flatMap((block) => block.lines ?? []);
  // Text that was deleted outright leaves its space, as a blank field would.
  if (!printed.length || !baselines.length) return null;
  const delta = Math.max(...baselines.map(level)) - Math.max(...printed.map(level));
  return Math.abs(delta) > blocks[0].fontSize * 0.6 ? { blocks, delta } : null;
}

/** Where the column a block sits in starts and ends, when other columns run beside it. */
function columnOf(page: PageState, blocks: TextBlock[]): { x0: number; x1: number } {
  const left = Math.min(...blocks.map((block) => block.x));
  const right = Math.max(...blocks.map((block) => block.column ?? block.x + block.width));
  const top = Math.min(...blocks.map((block) => block.y));
  const bottom = Math.max(...blocks.map((block) => block.y + block.height));
  const apart = (a: TextBlock, from: number, to: number) => a.x >= to - 1 || a.x + a.width <= from + 1;
  let x0 = 0;
  let x1 = page.width;
  for (const side of page.blocks) {
    if (blocks.includes(side) || side.isNew || (side.lines?.length ?? 0) < 2 || !apart(side, left, right)) continue;
    if (side.y >= bottom || side.y + side.height <= top) continue;
    // A column goes on below; a cell of a table's row doesn't.
    if (!page.blocks.some((each) => each !== side && each.y > bottom && apart(each, left, right) && !apart(each, side.x, side.x + side.width))) {
      continue;
    }
    if (side.x >= right - 1) x1 = Math.min(x1, (right + side.x) / 2);
    else x0 = Math.max(x0, (side.x + side.width + left) / 2);
  }
  return { x0, x1 };
}

/** Move one band of the picture, keeping every pixel: what it lands on goes where it came from. */
function move(
  image: ImageData,
  { cut, end, delta, slope, x0, x1 }: { cut: number; end: number; delta: number; slope: number; x0: number; x1: number },
): void {
  const { width, height } = image;
  const pixels = new Uint32Array(image.data.buffer);
  const column = new Uint32Array(height);
  for (let x = x0; x < x1; x += 1) {
    const offset = Math.round(slope * x);
    const from = Math.max(0, cut + offset + Math.min(0, delta));
    const to = Math.min(height, end + offset + Math.max(0, delta));
    const size = to - from;
    const by = Math.abs(delta);
    if (size <= by) continue;
    for (let i = 0; i < size; i += 1) column[i] = pixels[(from + i) * width + x];
    // Rotating the stretch swaps the band with the blank rows it moves into.
    const start = delta > 0 ? size - by : by;
    for (let i = 0; i < size; i += 1) pixels[(from + i) * width + x] = column[(start + i) % size];
  }
}

/**
 * Which rows are blank paper: rows that don't differ from the row above. Rules
 * and panels that run down the page don't count against a row, since moving it
 * only makes them longer or shorter.
 */
function blankRows(image: ImageData, x0: number, x1: number, slope: number): Uint8Array {
  const { width, height, data } = image;
  const light = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) light[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
  const offsets = new Int32Array(width);
  for (let x = 0; x < width; x += 1) offsets[x] = Math.round(slope * x);
  // Averaged along the row, so a photograph's grain doesn't count.
  const at = (x: number, y: number) => {
    const row = y * width;
    return (light[row + Math.max(0, x - 1)] + light[row + x] + light[row + Math.min(width - 1, x + 1)]) / 3;
  };
  const allowed = Math.max(1, Math.round((x1 - x0) * 0.001));
  const blank = new Uint8Array(height);
  for (let level = 0; level < height; level += 1) {
    let changes = 0;
    for (let x = x0; x < x1 && changes <= allowed; x += 1) {
      const y = level + offsets[x];
      if (y > 0 && y < height && Math.abs(at(x, y) - at(x, y - 1)) > 22) changes += 1;
    }
    blank[level] = changes <= allowed ? 1 : 0;
  }
  return blank;
}

/** Whether nothing crosses a column of pixels from `from` to `to`. */
function clearDown(image: ImageData, x: number, from: number, to: number, slope: number): boolean {
  const { width, height, data } = image;
  if (x <= 0 || x >= width) return true;
  const offset = Math.round(slope * x);
  for (let y = Math.max(0, from + offset); y < Math.min(height, to + offset); y += 1) {
    const i = (y * width + x) * 4;
    if (Math.abs(data[i] - data[i - 4]) + Math.abs(data[i + 1] - data[i - 3]) + Math.abs(data[i + 2] - data[i - 2]) > 66) return false;
  }
  return true;
}

/**
 * Where to cut, and how far down the band to move goes, in pixels. `blank`
 * rows are judged on the page as printed, `clear` ones with old words gone.
 */
function bandBelow(
  blank: Uint8Array,
  clear: () => Uint8Array,
  bottom: number,
  size: number,
  delta: number,
  pitch: number,
): { cut: number; end: number } | null {
  const height = blank.length;
  /** The next run of blank rows at or after `from`. */
  const gap = (from: number) => {
    let start = from;
    while (start < height && !blank[start]) start += 1;
    let stop = start;
    while (stop < height && blank[stop]) stop += 1;
    return start < height ? { start, stop } : null;
  };
  // A gap this wide ends the flow: what is beyond it stays where it is.
  const wide = Math.max(pitch * 2.5, delta + pitch * 0.75);
  let first = gap(Math.max(0, Math.round(bottom - size * 0.25)));
  while (first && first.stop - first.start < 2) first = gap(first.stop + 1);
  if (!first || first.stop >= height || first.stop - first.start >= wide) return null;

  let absorbing = gap(first.stop);
  while (absorbing && absorbing.stop < height && absorbing.stop - absorbing.start < wide) absorbing = gap(absorbing.stop);
  const room = absorbing ? absorbing.stop - absorbing.start : 0;
  if (delta > 0) {
    if (!absorbing || room < delta + size * 0.2) return null;
    return { cut: (first.start + first.stop) >> 1, end: absorbing.start };
  }
  // Moving up, the rows just above the cut must be empty to take its place.
  const cut = first.stop - 1;
  const emptied = clear();
  for (let y = cut + delta; y < cut; y += 1) if (y < 0 || !emptied[y]) return null;
  return { cut, end: absorbing ? absorbing.start : height };
}

/**
 * Make room on a canvas holding the page, with the old words already taken out
 * and the new ones not yet drawn, and say what moved. `printed` is the page
 * before anything was taken out, which shows what follows what.
 */
export function makeRoom(context: CanvasRenderingContext2D, page: PageState, growths: Growth[], printed: ImageData): Shift[] {
  const { width, height } = context.canvas;
  const sx = width / page.width;
  const sy = height / page.height;
  const shifts: Shift[] = [];
  const bottomOf = ({ blocks }: Growth) => {
    const slope = slopeOf(blocks[0]);
    return Math.max(
      ...blocks.flatMap((block) =>
        (block.lines ?? []).map((line) => {
          const ink = line.top === undefined ? block.fontSize * 0.22 : line.top + (line.height ?? 0) - line.baseline;
          return line.baseline - slope * line.x + ink;
        }),
      ),
    );
  };

  for (const growth of [...growths].sort((a, b) => bottomOf(a) - bottomOf(b))) {
    const { blocks } = growth;
    const slope = slopeOf(blocks[0]);
    const tilt = (slope * sy) / sx;
    const column = columnOf(page, blocks);
    const middle = blocks[0].x + blocks[0].width / 2;
    const bottom = bottomOf(growth);
    // Where this text is now, after what moved above it.
    const now = bottom + shiftAt(shifts, middle, bottom + slope * middle - blocks[0].fontSize * 0.5);
    const x0 = Math.max(0, Math.round(column.x0 * sx));
    const x1 = Math.min(width, Math.round(column.x1 * sx));
    const image = context.getImageData(0, 0, width, height);
    const delta = Math.round(growth.delta * sy);
    const size = blocks[0].fontSize * sy;
    const band = bandBelow(
      blankRows(printed, x0, x1, tilt),
      () => blankRows(image, x0, x1, tilt),
      now * sy,
      size,
      delta,
      size * blocks[0].lineHeight,
    );
    if (!band || delta === 0) continue;
    const from = Math.min(band.cut, band.cut + delta);
    const to = Math.max(band.end, band.end + delta);
    if (!clearDown(printed, x0, from, to, tilt) || !clearDown(printed, x1, from, to, tilt)) continue;
    move(image, { ...band, delta, slope: tilt, x0, x1 });
    move(printed, { ...band, delta, slope: tilt, x0, x1 });
    context.putImageData(image, 0, 0);
    shifts.push({ cut: band.cut / sy, end: band.end / sy, delta: delta / sy, slope, x0: column.x0, x1: column.x1 });
  }
  return shifts;
}
