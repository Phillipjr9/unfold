/**
 * Help for reading a picture: a map of where the ink is with the background
 * taken out, so faint and light-on-dark text reads like black on white, and
 * the dot leaders that otherwise garble the words either side of them.
 */
export type Pixels = { data: Uint8ClampedArray; width: number; height: number };
export type Box = { x0: number; y0: number; x1: number; y1: number };

export type InkMap = {
  width: number;
  height: number;
  /** 0 is background, 255 the strongest ink nearby. */
  ink: Uint8Array;
  /** The background colour around a point. */
  paper: (x: number, y: number) => [number, number, number];
};

const TILE = 48;
/** Differences smaller than this share of full contrast stay faint. */
const FAINTEST = 70;

/** `tile` is the patch each background colour is judged from; it must be well wider than a stroke. */
export function inkMap({ data, width, height }: Pixels, tile = TILE): InkMap {
  const columns = Math.max(1, Math.round(width / tile));
  const rows = Math.max(1, Math.round(height / tile));
  const background = new Float32Array(columns * rows * 3);
  const strength = new Float32Array(columns * rows);
  const histogram = new Uint32Array(256 * 3);
  const spread = new Uint32Array(256);

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x0 = Math.floor((column * width) / columns);
      const x1 = Math.floor(((column + 1) * width) / columns);
      const y0 = Math.floor((row * height) / rows);
      const y1 = Math.floor(((row + 1) * height) / rows);
      const at = row * columns + column;

      // The background is the middle colour: text rarely covers half a tile.
      histogram.fill(0);
      let count = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * width + x) * 4;
          for (let c = 0; c < 3; c += 1) histogram[c * 256 + data[i + c]] += 1;
          count += 1;
        }
      }
      for (let c = 0; c < 3; c += 1) {
        let seen = 0;
        let value = 0;
        while (value < 255 && (seen += histogram[c * 256 + value]) * 2 < count) value += 1;
        background[at * 3 + c] = value;
      }

      spread.fill(0);
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * width + x) * 4;
          spread[
            Math.max(
              Math.abs(data[i] - background[at * 3]),
              Math.abs(data[i + 1] - background[at * 3 + 1]),
              Math.abs(data[i + 2] - background[at * 3 + 2]),
            ) | 0
          ] += 1;
        }
      }
      let seen = 0;
      let value = 255;
      while (value > 0 && (seen += spread[value]) <= count * 0.01) value -= 1;
      strength[at] = Math.max(FAINTEST, value);
    }
  }

  // Blend between tile centres.
  const between = (position: number, size: number, count: number) => {
    const at = Math.min(count - 1, Math.max(0, ((position + 0.5) * count) / size - 0.5));
    const first = Math.floor(at);
    return [first, Math.min(count - 1, first + 1), at - first] as const;
  };
  const across = Array.from({ length: width }, (_, x) => between(x, width, columns));
  const blend = (values: Float32Array, step: number, c: number, x: number, down: readonly [number, number, number]) => {
    const [left, right, wx] = across[x];
    const [above, below, wy] = down;
    const top = values[(above * columns + left) * step + c] * (1 - wx) + values[(above * columns + right) * step + c] * wx;
    const bottom = values[(below * columns + left) * step + c] * (1 - wx) + values[(below * columns + right) * step + c] * wx;
    return top * (1 - wy) + bottom * wy;
  };

  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const down = between(y, height, rows);
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const away = Math.max(
        Math.abs(data[i] - blend(background, 3, 0, x, down)),
        Math.abs(data[i + 1] - blend(background, 3, 1, x, down)),
        Math.abs(data[i + 2] - blend(background, 3, 2, x, down)),
      );
      ink[y * width + x] = Math.min(255, (away * 255) / blend(strength, 1, 0, x, down));
    }
  }

  return {
    width,
    height,
    ink,
    paper: (x, y) => {
      const at = Math.min(width - 1, Math.max(0, Math.round(x)));
      const down = between(Math.min(height - 1, Math.max(0, y)), height, rows);
      return [blend(background, 3, 0, at, down), blend(background, 3, 1, at, down), blend(background, 3, 2, at, down)];
    },
  };
}

/** A connected patch of ink: the box around it and how many pixels it covers. */
type Blob = Box & { area: number };

/** Separate blobs of ink and the boxes around them. */
function blobs({ ink, width, height }: InkMap, threshold: number): Blob[] {
  const parent: number[] = [];
  const boxes: Blob[] = [];
  const root = (index: number) => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  };
  let previous: Array<[number, number, number]> = [];
  for (let y = 0; y < height; y += 1) {
    const current: Array<[number, number, number]> = [];
    let first = 0;
    for (let x = 0; x < width; x += 1) {
      if (ink[y * width + x] <= threshold) continue;
      const start = x;
      while (x + 1 < width && ink[y * width + x + 1] > threshold) x += 1;
      let id = -1;
      while (first < previous.length && previous[first][1] < start - 1) first += 1;
      for (let i = first; i < previous.length && previous[i][0] <= x + 1; i += 1) {
        const other = root(previous[i][2]);
        if (id < 0) id = other;
        else if (other !== id) {
          parent[other] = id;
          const a = boxes[id];
          const b = boxes[other];
          a.x0 = Math.min(a.x0, b.x0);
          a.y0 = Math.min(a.y0, b.y0);
          a.x1 = Math.max(a.x1, b.x1);
          a.y1 = Math.max(a.y1, b.y1);
          a.area += b.area;
        }
      }
      if (id < 0) {
        id = boxes.length;
        parent.push(id);
        boxes.push({ x0: start, y0: y, x1: x + 1, y1: y + 1, area: x + 1 - start });
      } else {
        const box = boxes[id];
        box.area += x + 1 - start;
        box.x0 = Math.min(box.x0, start);
        box.x1 = Math.max(box.x1, x + 1);
        box.y1 = y + 1;
      }
      current.push([start, x, id]);
    }
    previous = current;
  }
  return boxes.filter((_, index) => root(index) === index);
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/**
 * Rows of small, evenly spaced dots or dashes, like the leaders between a
 * menu's dishes and prices. Returns each mark and the stretch each row covers.
 *
 * Small lettering is also a row of small marks, so these must look like
 * leaders: solid, not upright, and unless they are dashes, well apart.
 */
export function findLeaders(map: InkMap): { marks: Box[]; runs: Box[] } {
  const small = Math.max(8, Math.round(Math.max(map.width, map.height) * 0.006));
  const candidates = blobs(map, 90)
    .filter((box) => {
      const w = box.x1 - box.x0;
      const h = box.y1 - box.y0;
      if (w < 2 || h < 2 || h > small || w > (h * 2 <= small ? small * 3 : small)) return false;
      return h <= w * 1.8 && box.area >= w * h * 0.6;
    })
    .sort((a, b) => a.x0 - b.x0);

  const marks: Box[] = [];
  const runs: Box[] = [];
  const open: Blob[][] = [];
  const middle = (box: Box) => (box.y0 + box.y1) / 2;
  const alike = (a: number, b: number) => a <= b * 1.6 + 1 && b <= a * 1.6 + 1;
  // Only bare paper lies between the dots of a leader; between like letters lie others.
  const clear = (a: Box, b: Box) => {
    for (let y = Math.min(a.y0, b.y0); y < Math.max(a.y1, b.y1); y += 1) {
      for (let x = a.x1; x < b.x0; x += 1) if (map.ink[y * map.width + x] > 90) return false;
    }
    return true;
  };
  for (const box of candidates) {
    const row = open.find((chain) => {
      const last = chain[chain.length - 1];
      return (
        Math.abs(middle(box) - middle(last)) <= 3 &&
        box.x0 >= last.x1 &&
        box.x0 - last.x1 <= small * 4 &&
        alike(box.x1 - box.x0, last.x1 - last.x0) &&
        alike(box.y1 - box.y0, last.y1 - last.y0) &&
        clear(last, box)
      );
    });
    if (row) row.push(box);
    else open.push([box]);
  }

  for (const chain of open) {
    if (chain.length < 6) continue;
    const steps = chain.slice(1).map((box, i) => box.x0 - chain[i].x0);
    const usual = median(steps);
    if (median(steps.map((step) => Math.abs(step - usual))) > usual * 0.25) continue;
    const wide = median(chain.map((box) => box.x1 - box.x0));
    const flat = median(chain.map((box) => box.y1 - box.y0)) * 2 <= wide;
    if (!flat && usual - wide < wide * 0.6) continue;
    marks.push(...chain);
    runs.push({
      x0: chain[0].x0,
      x1: chain[chain.length - 1].x1,
      y0: Math.min(...chain.map((box) => box.y0)),
      y1: Math.max(...chain.map((box) => box.y1)),
    });
  }
  return { marks, runs };
}

/** Heights of letter-sized marks, shortest first. */
function letterHeights(map: InkMap): number[] {
  return blobs(map, 96)
    .flatMap((box) => {
      const w = box.x1 - box.x0;
      const h = box.y1 - box.y0;
      // Letters, not specks, ruled lines, pictures or panels.
      return h >= 5 && h <= 120 && w >= 2 && w <= h * 2.5 ? [h] : [];
    })
    .sort((a, b) => a - b);
}

/** The height most letters stand at, in pixels; 0 when there is hardly any lettering. */
export function letterHeight(map: InkMap): number {
  const heights = letterHeights(map);
  return heights.length < 40 ? 0 : heights[heights.length >> 1];
}

/**
 * The height of the smaller lettering: the fifteenth percentile, so a page
 * whose body text is large but whose fine print is tiny still reports the
 * tiny size. 0 when there is hardly any lettering.
 */
export function smallLetterHeight(map: InkMap): number {
  const heights = letterHeights(map);
  return heights.length < 40 ? 0 : heights[Math.floor(heights.length * 0.15)];
}

/**
 * Clumps of ink that could be words, for a second look at what was skipped.
 * None is taller than `share` of the picture's longer side.
 */
export function findClusters(
  map: InkMap,
  share = 0.12,
  threshold = 96,
  minHeight = 10,
  limit = 80,
): Box[] {
  const tallest = Math.max(map.width, map.height) * share;
  const found = blobs(map, threshold);
  const usual = found.map((box) => box.y1 - box.y0).filter((h) => h >= 8).sort((a, b) => a - b);
  const typical = usual[usual.length >> 1] ?? 0;
  const parts = found
    .filter((box) => {
      const w = box.x1 - box.x0;
      const h = box.y1 - box.y0;
      // Skip pictures, frames running off the edge, and ruled lines.
      if (h > tallest || w > Math.max(h * 30, tallest) || (h < 6 && w > 24)) return false;
      // A tall sliver is the shadow of an edge, not a letter.
      if (w < h * 0.1 && h > typical * 1.8) return false;
      return box.x0 > 1 && box.y0 > 1 && box.x1 < map.width - 1 && box.y1 < map.height - 1;
    })
    .sort((a, b) => a.x0 - b.x0);
  // So many specks means texture, not lettering.
  if (parts.length > 6000) return [];

  const clusters: Box[] = [];
  for (const part of parts) {
    const h = part.y1 - part.y0;
    const home = clusters.find((box) => {
      // Something far taller than the word so far is no part of it, and grain
      // far taller than a letter is no word for the letter to join.
      if (box.y1 - box.y0 >= 8 && h > (box.y1 - box.y0) * 2.5) return false;
      if (box.y1 - box.y0 > Math.max(h, 8) * 6) return false;
      const size = Math.max(h, box.y1 - box.y0);
      const gap = part.x0 - box.x1;
      const rows = Math.min(part.y1, box.y1) - Math.max(part.y0, box.y0);
      // Side by side on a row, or a dot or accent just above or below.
      return rows >= Math.min(h, box.y1 - box.y0) * 0.4 ? gap <= size : gap <= 0 && -rows <= size * 0.35;
    });
    if (!home) {
      clusters.push({ ...part });
      continue;
    }
    home.x0 = Math.min(home.x0, part.x0);
    home.y0 = Math.min(home.y0, part.y0);
    home.x1 = Math.max(home.x1, part.x1);
    home.y1 = Math.max(home.y1, part.y1);
  }
  return clusters
    .filter((box) => box.y1 - box.y0 >= minHeight && box.y1 - box.y0 <= tallest && box.x1 - box.x0 >= 4)
    .sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))
    .slice(0, limit)
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

/** How many degrees clockwise the lines of a picture run off level. */
export function skewOf(map: InkMap): number {
  // The feet of letter-sized marks sit along the baselines. Slivers, as from
  // wood grain or a paper edge, have feet anywhere and are left out.
  const tallest = Math.max(map.width, map.height) * 0.06;
  const feet = blobs(map, 96).filter((box) => {
    const h = box.y1 - box.y0;
    return h >= 8 && h <= tallest && box.x1 - box.x0 <= h * 2.5 && box.x1 - box.x0 >= h * 0.15;
  });
  if (feet.length < 25 || feet.length > 20000) return 0;

  const rows = new Int32Array(Math.ceil((map.height + map.width) / 2));
  const unevenness = (degrees: number) => {
    const slope = Math.tan((degrees * Math.PI) / 180);
    const shift = Math.ceil(map.width * Math.abs(slope)) + 1;
    rows.fill(0);
    for (const box of feet) rows[Math.round((box.y1 - ((box.x0 + box.x1) / 2) * slope + shift) / 3)] += 1;
    let sum = 0;
    for (let i = 0; i < rows.length; i += 1) sum += rows[i] * (rows[i] + (rows[i + 1] ?? 0));
    return sum;
  };
  const level = unevenness(0);
  let best = 0;
  let score = level;
  for (const step of [0.5, 0.1]) {
    const around = best;
    const reach = step === 0.5 ? 10 : 0.5;
    for (let angle = around - reach; angle <= around + reach + 1e-9; angle += step) {
      const value = unevenness(angle);
      if (value > score) {
        score = value;
        best = angle;
      }
    }
  }
  // Too slight to see, or no clearer than level: leave the picture as it is.
  return Math.abs(best) >= 0.35 && score > level * 1.2 ? Math.round(best * 10) / 10 : 0;
}
