/**
 * Underlines, strikethroughs and highlights in a picture. They are taken out
 * before the letters are measured or cut apart, which they would join into one,
 * and drawn again under whatever words end up there.
 */
import { clamp } from "@/lib/format";
import type { Rgb } from "./erase";

export type Pixels = { data: Uint8ClampedArray; width: number; height: number };

/** A bar or a highlight found beside one line, in pixels. */
export type Printed = { x0: number; x1: number; y0: number; y1: number; color: Rgb; fill: boolean; skips?: boolean };

/** Where to take one out; its edges may slope with the line. */
export type Band = { x0: number; x1: number; top: (x: number) => number; bottom: (x: number) => number; fill?: Rgb };

const distance = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

function colorAt({ data, width, height }: Pixels, x: number, y: number): Rgb {
  const i = (clamp(y, 0, height - 1) * width + clamp(x, 0, width - 1)) * 4;
  return [data[i], data[i + 1], data[i + 2]];
}

/** The bars and highlights of the line whose words are read in `box`. */
export function printedOn(pixels: Pixels, box: { x0: number; y0: number; x1: number; y1: number }, ink: Rgb, paper: Rgb): Printed[] {
  const least = Math.max(50, distance(ink, paper) * 0.35);
  // Recognition's line boxes are roomy, so go by where the ink really starts and ends.
  const inkedRow = (y: number) => {
    for (let x = box.x0; x < box.x1; x += 1) if (distance(colorAt(pixels, x, y), paper) > least) return true;
    return false;
  };
  let top = box.y0;
  while (top < box.y1 && !inkedRow(top)) top += 1;
  let bottom = box.y1;
  while (bottom > top && !inkedRow(bottom - 1)) bottom -= 1;
  const size = bottom - top;
  if (size < 6) return [];
  // A little past the line's ends: what runs on further is a table's or the page's.
  const left = clamp(Math.floor(box.x0 - size * 0.6), 0, pixels.width - 1);
  const right = clamp(Math.ceil(box.x1 + size * 0.6), 0, pixels.width - 1);
  const inside = (x0: number, x1: number) => x0 > left && x1 - 1 < right;

  // A highlight: a pale colour, unbroken for a stretch above or below the letters.
  const found: Array<{ x0: number; x1: number; y0: number; y1: number; color: Rgb; longest: number }> = [];
  const pale = (color: Rgb) => distance(color, paper) > 60 && distance(color, paper) <= 450;
  for (let y = Math.max(0, top - Math.round(size * 0.3)); y < Math.min(pixels.height, bottom + Math.round(size * 0.3)); y += 1) {
    for (let x = left, start = left; x <= right + 1; x += 1) {
      const color = colorAt(pixels, start, y);
      if (x <= right && pale(color) && distance(colorAt(pixels, x, y), color) < 30) continue;
      if (x - start >= size * 0.5 && pale(color)) {
        // Its soft edges are a shade apart, and still the same highlight.
        const same = found.find((f) => distance(f.color, color) < 90 && start < f.x1 + size * 0.5 && x > f.x0 - size * 0.5 && y - f.y1 < size);
        if (same) {
          same.x0 = Math.min(same.x0, start);
          same.x1 = Math.max(same.x1, x);
          same.y1 = y + 1;
          same.longest = Math.max(same.longest, x - start);
        } else found.push({ x0: start, x1: x, y0: y, y1: y + 1, color, longest: x - start });
      }
      start = x;
      if (x <= right && !pale(colorAt(pixels, x, y))) start = x + 1;
    }
  }
  /** The commonest pale colour in a box. */
  const shade = ({ x0, x1, y0, y1 }: { x0: number; x1: number; y0: number; y1: number }): Rgb => {
    const tally = new Map<number, [number, number, number, number]>();
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const color = colorAt(pixels, x, y);
        if (!pale(color)) continue;
        const key = ((color[0] >> 4) << 8) | ((color[1] >> 4) << 4) | (color[2] >> 4);
        const sum = tally.get(key) ?? [0, 0, 0, 0];
        tally.set(key, [sum[0] + color[0], sum[1] + color[1], sum[2] + color[2], sum[3] + 1]);
      }
    }
    const [r, g, b, count] = [...tally.values()].sort((a, b) => b[3] - a[3])[0] ?? [...paper, 1];
    return [r / count, g / count, b / count];
  };
  /** Mostly its own colour, as soft-edged letters' strokes together never are. */
  const solid = ({ x0, x1, y0, y1, color }: Printed) => {
    let same = 0;
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (distance(colorAt(pixels, x, y), color) < 30) same += 1;
    return same > (x1 - x0) * (y1 - y0) * 0.45;
  };
  /** Something else lies beyond its edges, unlike a shadow across a photo. */
  const apart = ({ x0, x1, y0, y1, color }: Printed) => {
    const around: Array<[number, number]> = [];
    for (let x = x0; x < x1; x += 3) around.push([x, y0 - 3], [x, y1 + 2]);
    for (let y = y0; y < y1; y += 3) around.push([x0 - 3, y], [x1 + 2, y]);
    return around.filter(([x, y]) => distance(colorAt(pixels, x, y), color) > 40).length > around.length * 0.75;
  };
  // Longer and taller than a letter, and ending in plain page: not a table's cell.
  const fills: Printed[] = [];
  for (const each of found) {
    const { x0, x1, y0, y1, longest } = each;
    if (longest <= size * 1.2 || y1 - y0 <= size * 0.8 || y1 - y0 >= size * 2 || !inside(x0, x1)) continue;
    const fill: Printed = { x0, x1, y0, y1, color: shade(each), fill: true };
    if (!solid(fill) || !apart(fill)) continue;
    // Rows of two shades may have found one highlight twice.
    const twin = fills.find((f) => f.x0 < x1 && x0 < f.x1 && f.y0 < y1 && y0 < f.y1 && distance(f.color, fill.color) < 60);
    if (twin) Object.assign(twin, { x0: Math.min(twin.x0, x0), x1: Math.max(twin.x1, x1), y0: Math.min(twin.y0, y0), y1: Math.max(twin.y1, y1) });
    else fills.push(fill);
  }

  /** Stretches of a row inked like a bar, ending inside the window. */
  const runs = (y: number) => {
    const marked = (x: number) =>
      distance(colorAt(pixels, x, y), paper) > least && !fills.some((f) => distance(colorAt(pixels, x, y), f.color) < 30);
    const spans: Array<[number, number]> = [];
    for (let x = left, start = -1; x <= right + 1; x += 1) {
      if (x <= right && marked(x)) {
        if (start < 0) start = x;
        continue;
      }
      if (start >= 0 && x - start >= size * 0.25 && inside(start, x)) spans.push([start, x]);
      start = -1;
    }
    return spans;
  };

  // Thin unbroken bars: no run of letters is that solid.
  const open: Printed[] = [];
  const last = Math.min(pixels.height - 1, Math.round(bottom + size * 0.3));
  for (let y = Math.round(top + size * 0.2); y <= last; y += 1) {
    for (const [x0, x1] of runs(y)) {
      const bar = open.find((each) => each.y1 === y && Math.abs(each.x0 - x0) < 4 && Math.abs(each.x1 - x1) < 4);
      if (bar) bar.y1 = y + 1;
      else open.push({ x0, x1, y0: y, y1: y + 1, color: ink, fill: false });
    }
  }
  const bars: Array<Printed & { longest: number }> = [];
  const thin = open.filter((bar) => bar.y1 - bar.y0 <= Math.max(2, size * 0.16)).sort((a, b) => a.x0 - b.x0);
  /** Whether something crosses the rows of a bar between two columns: a descender. */
  const crossed = (from: number, to: number, bar: Printed) => {
    for (let x = from; x < to; x += 1) if (distance(colorAt(pixels, x, bar.y0), paper) > least) return true;
    return false;
  };
  const low = (bar: Printed) => bar.y0 > top + size * 0.65;
  for (const bar of thin) {
    // Some underlines break around descenders. A strikethrough never breaks, and
    // joining pieces at that height would make one out of letters' crossbars.
    const before = bars.find(
      (each) =>
        low(bar) &&
        Math.abs(each.y0 - bar.y0) <= 1 &&
        Math.abs(each.y1 - bar.y1) <= 1 &&
        (bar.x0 - each.x1 < size * 0.6 || (bar.x0 - each.x1 < size * 1.3 && crossed(each.x1, bar.x0, bar))),
    );
    if (before) {
      before.x1 = Math.max(before.x1, bar.x1);
      before.longest = Math.max(before.longest, bar.x1 - bar.x0);
    } else bars.push({ ...bar, longest: bar.x1 - bar.x0 });
  }
  /** The strongest colour along a bar: a single spot may fall in a break. */
  const colorOf = (bar: Printed) =>
    [0.1, 0.25, 0.4, 0.55, 0.7, 0.85]
      .map((part) => colorAt(pixels, Math.round(bar.x0 + (bar.x1 - bar.x0) * part), (bar.y0 + bar.y1 - 1) >> 1))
      .sort((a, b) => distance(b, paper) - distance(a, paper))[0];
  /** An underline stands clear of the letters; their feet, run together, do not. */
  const clear = ({ x0, x1, y0 }: Printed) =>
    [1, 2, 3].some((up) => {
      let inked = 0;
      for (let x = x0; x < x1; x += 1) if (distance(colorAt(pixels, x, y0 - up), paper) > least) inked += 1;
      return inked < (x1 - x0) * 0.12;
    });
  /** Whether an underline stops short of a descender crossing it, rather than running into it. */
  const broken = (bar: Printed) => {
    const full = distance(bar.color, paper) || 1;
    const below = (x: number) => distance(colorAt(pixels, x, bar.y1 + 1), paper) > least;
    const covered = (x: number) => {
      let most = 0;
      for (let y = bar.y0; y < bar.y1; y += 1) most = Math.max(most, distance(colorAt(pixels, x, y), paper) / full);
      return most;
    };
    for (let x = bar.x0 + 2; x < bar.x1 - 2; x += 1) {
      if (!below(x)) continue;
      const side = !below(x - 1) ? -1 : !below(x + 1) ? 1 : 0;
      if (side && Math.min(covered(x + side), covered(x + side * 2)) < 0.55) return true;
    }
    return false;
  };
  return [
    ...fills,
    ...bars
      // A dash is as solid as a strikethrough, but no longer than a letter is tall.
      .filter((bar) => (low(bar) ? bar.longest >= size * 0.9 && clear(bar) : bar.longest >= size * 1.4))
      .map(({ x0, x1, y0, y1, ...bar }) => ({ x0, x1, y0, y1, color: colorOf({ x0, x1, y0, y1, ...bar }), fill: false }))
      .map((bar) => (low(bar) && broken(bar) ? { ...bar, skips: true } : bar)),
  ];
}

/** Take a bar or highlight out of `pixels`, keeping the letters that cross it. */
export function unprint(pixels: Pixels, band: Band, ink: Rgb, paper: Rgb): void {
  const { data, width, height } = pixels;
  const least = Math.max(50, distance(ink, paper) * 0.35);
  const inked = (x: number, y: number) => distance(colorAt(pixels, x, y), paper) > least;
  const axis: Rgb = band.fill ? [ink[0] - band.fill[0], ink[1] - band.fill[1], ink[2] - band.fill[2]] : [0, 0, 0];
  const length = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2 || 1;
  for (let x = Math.max(0, Math.floor(band.x0)); x < Math.min(width, Math.ceil(band.x1)); x += 1) {
    const top = Math.max(0, Math.floor(band.top(x)));
    const bottom = Math.min(height, Math.ceil(band.bottom(x)));
    // A descender passes through: ink both just over and just under.
    if (!band.fill && inked(x, top - 1) && inked(x, bottom)) continue;
    for (let y = top; y < bottom; y += 1) {
      const at = (y * width + x) * 4;
      if (!band.fill) {
        for (let c = 0; c < 3; c += 1) data[at + c] = paper[c];
        continue;
      }
      // How much ink lies over the highlight here, laid over the page instead.
      const over = [0, 1, 2].reduce((sum, c) => sum + (data[at + c] - band.fill![c]) * axis[c], 0) / length;
      const amount = clamp(over, 0, 1);
      for (let c = 0; c < 3; c += 1) data[at + c] = paper[c] + amount * (ink[c] - paper[c]);
    }
  }
}
