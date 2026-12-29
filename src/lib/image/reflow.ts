/**
 * What follows a paragraph moves with its end: when an edit adds lines, the
 * page below is moved down to make room, and when it takes lines away, up.
 * Pixels are only rearranged, never redrawn, and nothing moves unless blank
 * paper can be found to cut along and to take up the difference.
 */
import type { Layout, Rect, SetLine } from "@/lib/fonts/layout";
import type { PageState, TextBlock, TextLine } from "@/lib/types";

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
export type Shift = {
  cut: number;
  end: number;
  delta: number;
  slope: number;
  x0: number;
  x1: number;
  /** All of one block's words moved this far along their line. */
  dx?: number;
  /** Only this block's words move, not the picture. */
  block?: string;
};

export const slopeOf = (block: TextBlock) => Math.tan(((block.angle ?? 0) * Math.PI) / 180);

/**
 * The lines as they were printed, before any dragging moved the block's own
 * lines to where it now stands. Everything that paints the old words out,
 * or cuts letters from them, must work from these: the print is still
 * there, however far the block was taken from it.
 */
export function printedLinesOf(block: TextBlock): TextLine[] {
  return block.printed?.length ? block.printed : (block.lines ?? []);
}

/** Whether the block was dragged from where it was printed. */
export function movedOf(block: TextBlock): boolean {
  if (!block.printed?.length) return false;
  const lines = block.lines ?? [];
  if (lines.length !== block.printed.length) return true;
  return block.printed.some(
    (line, index) => Math.abs(line.x - (lines[index]?.x ?? 1e9)) > 0.01 || Math.abs(line.baseline - (lines[index]?.baseline ?? 1e9)) > 0.01,
  );
}

/** Where a point printed on `line` at `x` is on the page, down from the line's own baseline. */
export const alongLine = (line: { x: number; baseline: number }, x: number, slope: number) => line.baseline + slope * (x - line.x);

/** How far something printed at (x, y) has moved. */
export function shiftAt(shifts: Shift[], x: number, y: number): number {
  let at = y;
  for (const shift of shifts) {
    if (shift.block !== undefined) continue;
    const level = at - shift.slope * x;
    if (x >= shift.x0 && x <= shift.x1 && level >= shift.cut && level < shift.end) at += shift.delta;
  }
  return at - y;
}

/** How far a block's own words were moved, along their line and down. */
export function nudgeOf(shifts: Shift[], block: TextBlock): { dx: number; dy: number } {
  const own = shifts.find((shift) => shift.block === block.id);
  return { dx: own?.dx ?? 0, dy: own?.delta ?? 0 };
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
/** A block as it is printed, whatever room has been made on the page since it was printed. */
export function printedBlock(block: TextBlock): TextBlock {
  const size = block.original?.fontSize ?? block.fontSize;
  const lines = block.lines ?? [];
  if (!lines.length) return block;
  const top = Math.min(...lines.map((line) => line.baseline)) - size * 0.95;
  const bottom = Math.max(...lines.map((line) => line.baseline)) + size * 0.3;
  return { ...block, y: top, height: bottom - top };
}

export function shiftedBlock(shifts: Shift[], block: TextBlock): TextBlock {
  const by = shiftOf(shifts, block);
  if (!by) return block;
  const first = block.lines?.[0];
  const slope = Math.tan(((block.angle ?? 0) * Math.PI) / 180);
  // A block read from a picture is centred where it was printed, so it moves in both directions.
  const dx = block.ocr && !block.isNew && first ? -slope * by : 0;
  return {
    ...block,
    x: block.x + dx,
    y: block.y + by,
    lines: block.lines && lowered(block.lines, by).map((line) => ({ ...line, x: line.x + dx })),
    printed: block.printed && lowered(block.printed, by).map((line) => ({ ...line, x: line.x + dx })),
  };
}

/** A block set in the face and size it was printed in, as words that only moved down from where they were printed are. */
export function asItsOwn(block: TextBlock): TextBlock {
  const own = block.original?.fontSize ?? block.fontSize;
  return {
    ...block,
    fontSize: own,
    fontFamily: block.original?.fontFamily ?? block.fontFamily,
    fontName: block.original?.fontName ?? block.fontName,
    bold: block.original?.bold ?? block.bold,
    italic: block.original?.italic ?? block.italic,
    letterSpacing: block.original?.letterSpacing ?? block.letterSpacing,
    original: block.original && { ...block.original, fontSize: own },
  };
}

/**
 * Words of the page's own text, below where a block's new lines are set past
 * their column, that have to move down to make room for them, and what is to
 * be painted out to do it. The new lines may run on under the block they ran
 * into, into the room beside it, so anything on the page they cross moves.
 */
export function roomForWide(page: PageState, wide: Array<{ block: TextBlock; layout: Layout }>): { shifts: Shift[]; covers: Array<Rect & { color: string }> } {
  const shifts: Shift[] = [];
  const covers: Array<Rect & { color: string }> = [];
  if (!wide.length) return { shifts, covers };
  const moved = new Set<TextLine>();
  for (const { block } of wide) for (const line of block.lines ?? []) moved.add(line);
  for (const { block, layout } of wide) {
    const lines = block.lines ?? [];
    if (!lines.length || !layout.lines.length) continue;
    const size = block.original?.fontSize ?? block.fontSize;
    const pitch = lines.length > 1 ? (lines[lines.length - 1].baseline - lines[0].baseline) / (lines.length - 1) : block.fontSize * (block.lineHeight || 1.2);
    const first = lines[0];
    const last = layout.lines[layout.lines.length - 1];
    const reach = Math.max(...layout.lines.map((line) => line.x + line.width));
    // From where the block's own last line was, down to where its words now end.
    const cut = lines[lines.length - 1].baseline + size * 0.45;
    const end = last.baseline + size * 0.3;
    const x0 = Math.min(...lines.map((line) => line.x)) - 1;
    const x1 = Math.max(block.column ?? 0, ...lines.map((line) => line.x + line.width), reach) + 1;
    if (end <= cut + size * 0.2) continue;
    const delta = Math.max(0, Math.round((end - lines[lines.length - 1].baseline - pitch) * 100) / 100);
    let hits = false;
    for (const other of page.blocks) {
      if (other.isNew || other.ocr || !other.lines?.length) continue;
      const own = other.original?.fontSize ?? other.fontSize;
      for (const line of other.lines) {
        if (moved.has(line)) continue;
        const top = line.baseline - own * 0.85;
        const bottom = line.baseline + own * 0.3;
        if (line.x >= x1 || line.x + line.width <= x0) continue;
        if (bottom <= cut || top >= end) continue;
        hits = true;
        const side = Math.max(1.5, own * 0.18);
        covers.push({ x: line.x - side, y: line.baseline - own * 0.95, width: line.width + side * 2, height: own * 1.3, color: other.background });
      }
    }
    if (hits && delta > 0) shifts.push({ cut, end: Math.max(end, cut + delta), delta, slope: 0, x0, x1 });
  }
  return { shifts, covers };
}

export function shiftedLayout(shifts: Shift[], block: TextBlock, layout: Layout): Layout {
  const by = shiftOf(shifts, block);
  const { dx, dy } = nudgeOf(shifts, block);
  // Covers are painted before anything moves, so they stay where the words were.
  const moved = {
    lines: lowered(layout.lines, by + dy).map((line) => (dx ? { ...line, x: line.x + dx } : line)),
    kept: lowered(layout.kept, by).map((line) => (dx ? { ...line, x: line.x + dx } : line)),
    ...(layout.set ? { set: lowered(layout.set, by + dy).map((line) => (dx ? { ...line, x: line.x + dx } : line)) } : {}),
  };
  // Words that only moved no longer need covering.
  return { ...layout, ...moved, covers: by || dx || dy ? [] : layout.covers };
}

/** How much lower `baselines` end than the block's printed lines, when that is a line or so. `lowered`, if it is set smaller now. */
export function growthOf(blocks: TextBlock[], baselines: Array<{ x: number; baseline: number; width?: number }>, lowered = 0): Growth | null {
  const slope = slopeOf(blocks[0]);
  const level = (each: { x: number; baseline: number }) => each.baseline - slope * each.x;
  const printed = blocks.flatMap((block) => (block.lines?.length ? block.lines : block.printed ?? []));
  // Text that was deleted outright leaves its space, as a blank field would.
  if (!printed.length || !baselines.length) return null;
  // A centred heading set smaller is lowered, not longer: what follows it stays.
  const first = blocks[0];
  const own = first.original?.fontSize ?? first.fontSize;
  if (lowered > 0 && first.align !== "left" && first.lines?.length) {
    const line = first.lines[0];
    const middle = line.x + line.width / 2;
    const set = baselines.filter((each) => Math.abs(each.x + (each.width ?? 0) / 2 - middle) < Math.max(own * 0.6, 4));
    if (set.length && set.every((each) => level(each) <= level(line) + own * 0.3)) return null;
  }
  const delta = Math.max(...baselines.map(level)) - Math.max(...printed.map(level));
  return Math.abs(delta) > (blocks[0].original?.fontSize ?? blocks[0].fontSize) * 0.6 ? { blocks, delta } : null;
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

/**
 * Move one band of the picture, keeping every pixel: what it lands on goes where
 * it came from. Where that would break a frame or a panel, `still` rows that
 * look like the place left behind are repeated there instead, and everything
 * travels along the picture's tilt so their sides still meet.
 */
function move(
  image: ImageData,
  { cut, end, delta, slope, x0, x1, still }: { cut: number; end: number; delta: number; slope: number; x0: number; x1: number; still?: number[] },
): void {
  if (!delta) return;
  const { width, height } = image;
  const pixels = new Uint32Array(image.data.buffer);
  const before = still ? image.data.slice() : null;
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
    if (!still || !before) continue;
    const [left, right] = delta > 0 ? [cut, cut + delta] : [end + delta, end];
    for (let y = from; y < to; y += 1) {
      const row = y - offset;
      const repeated = row >= left && row < right;
      const source = repeated ? still[(row - left) % still.length] + offset : from + ((start + y - from) % size);
      if (source < 0 || source >= height) continue;
      // What moves keeps its pixels as they are; repeated rows are sampled
      // between pixels, so that the sides run on straight.
      const across = repeated ? slope * (y - source) : Math.round(slope * (y - source));
      const part = across - Math.floor(across);
      const at = (source * width + Math.min(width - 2, Math.max(0, x + Math.floor(across)))) * 4;
      for (let c = 0; c < 4; c += 1) image.data[(y * width + x) * 4 + c] = before[at + c] * (1 - part) + before[at + 4 + c] * part;
    }
  }
}

/**
 * Whether two rows show the same things running down the page: the sides of a
 * frame, say, or the edges of a panel.
 */
function sameColumns(image: ImageData, a: number, b: number, x0: number, x1: number, slope: number): boolean {
  const { width, height, data } = image;
  const light = (x: number, y: number) => data[(y * width + x) * 4] * 0.299 + data[(y * width + x) * 4 + 1] * 0.587 + data[(y * width + x) * 4 + 2] * 0.114;
  let differing = 0;
  const across = Math.round(slope * (b - a));
  for (let x = x0; x < x1; x += 1) {
    const offset = Math.round(slope * x);
    const [p, q] = [a, b].map((row) => Math.min(height - 1, Math.max(0, row + offset)));
    if (Math.abs(light(x, p) - light(Math.min(width - 1, Math.max(0, x - across)), q)) > 40) differing += 1;
  }
  return differing <= 2;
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
): { cut: number; end: number; top: number } | null {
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
    return { cut: (first.start + first.stop) >> 1, end: absorbing.start, top: first.start };
  }
  // Moving up, the rows just above the cut must be empty to take its place.
  const cut = first.stop - 1;
  const emptied = clear();
  for (let y = cut + delta; y < cut; y += 1) if (y < 0 || !emptied[y]) return null;
  return { cut, end: absorbing ? absorbing.start : height, top: first.start };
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
    // Making room leaves the rows above the cut's look; taking it up, those below the band's.
    const like = delta > 0 ? band.cut - 1 : band.end;
    const taken = delta > 0 ? [band.end, band.end + delta - 1] : [band.cut + delta, band.cut - 1];
    const still =
      like < height && taken.some((row) => !sameColumns(image, like, row, x0, x1, tilt))
        ? Array.from({ length: 8 }, (_, i) => (delta > 0 ? band.cut - 1 - i : like + i)).filter((row) =>
            delta > 0 ? row >= band.top : row < height,
          )
        : undefined;
    move(image, { ...band, delta, slope: tilt, x0, x1, still: still?.length ? still : undefined });
    move(printed, { ...band, delta, slope: tilt, x0, x1, still: still?.length ? still : undefined });
    context.putImageData(image, 0, 0);
    shifts.push({ cut: band.cut / sy, end: band.end / sy, delta: delta / sy, slope, x0: column.x0, x1: column.x1 });
  }
  return shifts;
}
