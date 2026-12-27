"use client";

/** Pieces of a picture, turned level, and the colours of the lettering in them. */
import type { Rgb } from "./erase";

/** Ink coverage blurred by a Gaussian of `sigma` pixels. */
export function softened(data: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.ceil(sigma * 2.5);
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const total = kernel.reduce((sum, value) => sum + value, 0);
  const across = new Float32Array(data.length);
  const output = new Float32Array(data.length);
  for (let pass = 0; pass < 2; pass += 1) {
    const from = pass === 0 ? data : across;
    const to = pass === 0 ? across : output;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let sum = 0;
        for (let k = -radius; k <= radius; k += 1) {
          const u = pass === 0 ? x + k : x;
          const v = pass === 0 ? y : y + k;
          if (u >= 0 && v >= 0 && u < width && v < height) sum += from[v * width + u] * kernel[k + radius];
        }
        to[y * width + x] = sum / total;
      }
    }
  }
  return output;
}

/**
 * The four pixels round a point `f` past the second, weighted to keep edges
 * sharp: turning lettering level and back by plain blending smears it.
 */
function cubic(f: number): [number, number, number, number] {
  const g = f * f;
  return [(-f * g + 2 * g - f) / 2, (3 * f * g - 5 * g + 2) / 2, (-3 * f * g + 4 * g + f) / 2, (f * g - g) / 2];
}

/** `value(i, j)` read at (x, y), no darker or lighter than the four pixels nearest. */
export function sharp(x: number, y: number, value: (i: number, j: number) => number): number {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const across = cubic(x - left);
  const down = cubic(y - top);
  let sum = 0;
  let low = Infinity;
  let high = -Infinity;
  for (let j = 0; j < 4; j += 1) {
    for (let i = 0; i < 4; i += 1) {
      const found = value(left + i - 1, top + j - 1);
      sum += found * across[i] * down[j];
      if (i === 1 || i === 2) {
        if (j !== 1 && j !== 2) continue;
        low = Math.min(low, found);
        high = Math.max(high, found);
      }
    }
  }
  return Math.min(high, Math.max(low, sum));
}

/** A word's part of the picture, turned level, with the baseline at row `asc`. */
export type Patch = { data: Float32Array; width: number; height: number; res: number; pad: number; asc: number };

export function patchOf(
  region: ImageData,
  origin: { x: number; y: number },
  start: { x: number; y: number },
  angle: number,
  length: number,
  size: number,
): Patch {
  const res = angle === 0 ? 1 : 2;
  const pad = Math.ceil(size * 0.25);
  const asc = Math.ceil(size * 1.15);
  const width = Math.ceil((length + pad * 2) * res);
  const height = Math.ceil((asc + size * 0.45) * res);
  const data = new Float32Array(width * height * 3);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x0 = Math.floor(start.x);
  const y0 = Math.round(start.y);
  const at = (x: number, y: number) =>
    (Math.min(region.height - 1, Math.max(0, y)) * region.width + Math.min(region.width - 1, Math.max(0, x))) * 4;
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width; i += 1) {
      const out = (j * width + i) * 3;
      if (angle === 0) {
        const from = at(x0 - pad + i - origin.x, y0 - asc + j - origin.y);
        for (let c = 0; c < 3; c += 1) data[out + c] = region.data[from + c];
        continue;
      }
      const s = (i + 0.5) / res - pad;
      const t = (j + 0.5) / res - asc;
      const x = start.x + s * cos - t * sin - origin.x - 0.5;
      const y = start.y + s * sin + t * cos - origin.y - 0.5;
      for (let c = 0; c < 3; c += 1) data[out + c] = sharp(x, y, (a, b) => region.data[at(a, b) + c]);
    }
  }
  return { data, width, height, res, pad, asc };
}

/** The commonest colour is the paper; what differs most from it is the ink. */
export function coloursOf({ data, width, height }: Patch): { ink: Rgb; paper: Rgb } | null {
  const buckets = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < width * height * 3; i += 3) {
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const bucket = buckets.get(key) ?? [0, 0, 0, 0];
    bucket[0] += data[i];
    bucket[1] += data[i + 1];
    bucket[2] += data[i + 2];
    bucket[3] += 1;
    buckets.set(key, bucket);
  }
  const common = [...buckets.values()].sort((a, b) => b[3] - a[3])[0];
  const paper: Rgb = [common[0] / common[3], common[1] / common[3], common[2] / common[3]];

  const away = new Float32Array(width * height);
  for (let i = 0; i < away.length; i += 1) {
    away[i] = Math.abs(data[i * 3] - paper[0]) + Math.abs(data[i * 3 + 1] - paper[1]) + Math.abs(data[i * 3 + 2] - paper[2]);
  }
  const strongest = [...away].sort((a, b) => b - a)[Math.floor(away.length * 0.01)];
  if (strongest < 40) return null;
  const average = (pick: (i: number) => boolean): { colour: Rgb; count: number } => {
    const sum: Rgb = [0, 0, 0];
    let count = 0;
    for (let i = 0; i < away.length; i += 1) {
      if (!pick(i)) continue;
      for (let c = 0; c < 3; c += 1) sum[c] += data[i * 3 + c];
      count += 1;
    }
    return { colour: [sum[0] / count, sum[1] / count, sum[2] / count], count };
  };
  // The middles of strokes, where the paper's colour hasn't bled in.
  const inside = average((i) => {
    const x = i % width;
    if (x < 1 || x >= width - 1 || i < width || i >= away.length - width) return false;
    for (const near of [0, -1, 1, -width, width]) if (away[i + near] < strongest * 0.75) return false;
    return true;
  });
  return { ink: inside.count >= 8 ? inside.colour : average((i) => away[i] >= strongest * 0.85).colour, paper };
}

