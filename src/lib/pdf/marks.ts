/**
 * What dresses printed text besides its font: words in a colour of their own,
 * underlines, strikethroughs and highlights. Noted at import, so that words
 * typed in their place are dressed the same.
 */
import { clamp } from "@/lib/format";
import type { TextRule } from "@/lib/types";

export type PagePicture = { pixels: Uint8ClampedArray; width: number; height: number; scale: number };

type Rgb = [number, number, number];

const distance = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const hex = (color: Rgb) => `#${color.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

/**
 * The bars and fills printed along one line of text. `x`, `endX`, `baseline`
 * and `size` are in points; `background` is the colour around the text.
 */
export function rulesOn(
  picture: PagePicture,
  line: { x: number; endX: number; baseline: number; size: number },
  background: string,
): TextRule[] {
  const { pixels, width, height, scale } = picture;
  const ground = [1, 3, 5].map((at) => parseInt(background.slice(at, at + 2), 16)) as Rgb;
  const em = line.size * scale;
  const base = line.baseline * scale;
  // A little past the line's ends: what runs on further is a table's or the page's.
  const left = clamp(Math.floor(line.x * scale - em * 0.6), 0, width - 1);
  const right = clamp(Math.ceil(line.endX * scale + em * 0.6), 0, width - 1);
  const row = (offset: number) => clamp(Math.round(base + offset * em), 0, height - 1);
  const at = (x: number, y: number): Rgb => {
    const i = (y * width + x) * 4;
    return [pixels[i], pixels[i + 1], pixels[i + 2]];
  };
  const rule = (from: number, to: number, top: number, bottom: number, color: Rgb): TextRule => ({
    from: Math.round((from / scale) * 100) / 100,
    to: Math.round((to / scale) * 100) / 100,
    top: Math.round(((top - base) / em) * 1000) / 1000,
    bottom: Math.round(((bottom - base) / em) * 1000) / 1000,
    color: hex(color),
  });

  /** Stretches of a row that `marked` accepts, ending inside the window. */
  const runs = (y: number, marked: (color: Rgb) => boolean, least: number) => {
    const found: Array<[number, number]> = [];
    for (let x = left, start = -1; x <= right + 1; x += 1) {
      if (x <= right && marked(at(x, y))) {
        if (start < 0) start = x;
        continue;
      }
      if (start >= 0 && x - start >= least && start > left && x - 1 < right) found.push([start, x]);
      start = -1;
    }
    return found;
  };

  /** Thin unbroken bars between two heights: no run of letters is that solid. */
  const bars = (from: number, to: number, least: number) => {
    const open: Array<{ from: number; to: number; top: number; bottom: number }> = [];
    for (let y = row(from); y <= row(to); y += 1) {
      for (const [x0, x1] of runs(y, (color) => distance(color, ground) > 100, least * em)) {
        const bar = open.find((each) => each.bottom === y && Math.abs(each.from - x0) < 3 && Math.abs(each.to - x1) < 3);
        if (bar) bar.bottom = y + 1;
        else open.push({ from: x0, to: x1, top: y, bottom: y + 1 });
      }
    }
    const thin = open.filter((bar) => bar.bottom - bar.top <= Math.max(2, em * 0.16));
    // Some underlines break around descenders.
    const whole: typeof thin = [];
    for (const bar of thin.sort((a, b) => a.from - b.from)) {
      const before = whole.find((each) => each.top === bar.top && each.bottom === bar.bottom && bar.from - each.to < em * 0.6);
      if (before) before.to = bar.to;
      else whole.push(bar);
    }
    return whole.map((bar) => {
      // Its edges rarely fall on whole pixels, so weigh how much of each is inked.
      const columns = [0.2, 0.4, 0.6, 0.8].map((part) => Math.round(bar.from + (bar.to - bar.from - 1) * part));
      const readings = columns.map((x) => {
        const rows = [bar.top - 1, ...Array.from({ length: bar.bottom - bar.top + 1 }, (_, i) => bar.top + i)];
        const ink = rows.map((y) => distance(at(x, clamp(y, 0, height - 1)), ground));
        const full = Math.max(...ink, 1);
        const covered = ink.reduce((sum, value) => sum + value / full, 0);
        const middle = ink.reduce((sum, value, i) => sum + (value / full) * (rows[i] + 0.5), 0) / covered;
        return { top: middle - covered / 2, bottom: middle + covered / 2, color: at(x, rows[ink.indexOf(full)]) };
      });
      const typical = readings.sort((a, b) => a.bottom - a.top - (b.bottom - b.top))[1];
      return rule(bar.from, bar.to, typical.top, typical.bottom, typical.color);
    });
  };

  /** A highlight: one pale colour behind the letters, unlike what is beyond them. */
  const fills = () => {
    const y = row(0.2);
    const tally = new Map<number, { color: Rgb; count: number }>();
    for (let x = left; x <= right; x += 1) {
      const color = at(x, y);
      const apart = distance(color, ground);
      if (apart <= 40 || apart > 450) continue;
      const key = ((color[0] >> 4) << 8) | ((color[1] >> 4) << 4) | (color[2] >> 4);
      const seen = tally.get(key) ?? { color, count: 0 };
      seen.count += 1;
      tally.set(key, seen);
    }
    const fill = [...tally.values()].sort((a, b) => b.count - a.count)[0];
    if (!fill || fill.count < em * 0.4) return [];
    const inside = (color: Rgb) => distance(color, fill.color) < 30 || distance(color, ground) > 450;
    return runs(y, inside, em * 0.6).flatMap(([x0, x1]) => {
      // Its height, read beside the first letter, has to end in plain page.
      const column = Math.min(x0 + 1, right);
      let top = y;
      while (top > 0 && top > y - em * 1.6 && distance(at(column, top - 1), ground) > 30) top -= 1;
      let bottom = y + 1;
      while (bottom < height && bottom < y + em && distance(at(column, bottom), ground) > 30) bottom += 1;
      if (top > base - em * 0.6 || top <= y - em * 1.6 || bottom >= y + em) return [];
      return [rule(x0, x1, top, bottom, fill.color)];
    });
  };

  const highlights = fills();
  const clear = (bar: TextRule) => !highlights.some((fill) => bar.from < fill.to && bar.to > fill.from);
  return [...highlights, ...[...bars(0.03, 0.32, 0.9), ...bars(-0.45, -0.18, 1.2)].filter(clear)];
}
