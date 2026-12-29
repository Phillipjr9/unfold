/**
 * Take text out of a picture. Every pixel in the box is replaced, blended from
 * the colours just outside its four edges, so nothing of the old words is left
 * behind. Plain and gradient backgrounds come out clean; busy photos get a
 * soft patch.
 */
export type Rgb = [number, number, number];

export type EraseRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Text and background colours, so stray ink at an edge isn't smeared in. */
  ink: Rgb;
  paper: Rgb;
  /**
   * The box cuts a row of dot leaders: widen it to the gaps between dots, and
   * blend from above and below only.
   */
  dotted?: boolean;
  /**
   * Only the letters in these parts of the box are to go: printed text stands
   * in the same style beside them and stays. Boxes are in the canvas's pixels.
   */
  inkOnly?: Array<{ x: number; y: number; width: number; height: number }>;
  /**
   * Only pixels of the ink's own colour are taken out, filled from the pixels
   * around them; the rest of the box stands exactly as printed. For patterned
   * paper, where taking the whole box out smooths the pattern away with the
   * words and leaves a washed patch behind them.
   */
  onlyInk?: boolean;
};

const distance = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

function smooth(edge: Rgb[], radius: number): Rgb[] {
  return edge.map((_, i) => {
    const sum: Rgb = [0, 0, 0];
    let count = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(edge.length - 1, i + radius); j += 1) {
      for (let c = 0; c < 3; c += 1) sum[c] += edge[j][c];
      count += 1;
    }
    return [sum[0] / count, sum[1] / count, sum[2] / count];
  });
}

/** Move an edge of `region` outwards until no dot crosses it. */
function toGap(context: CanvasRenderingContext2D, x: number, y: number, height: number, step: -1 | 1, paper: Rgb): number {
  const reach = Math.ceil(height / 4);
  const from = step > 0 ? x : x - reach;
  if (from < 0 || from + reach >= context.canvas.width) return x;
  const strip = context.getImageData(from, y, reach + 1, height).data;
  for (let moved = 0; moved < reach; moved += 1) {
    const column = x + step * moved - from;
    let marked = false;
    for (let j = 0; j < height && !marked; j += 1) {
      const i = (j * (reach + 1) + column) * 4;
      marked = distance([strip[i], strip[i + 1], strip[i + 2]], paper) > 30;
    }
    if (!marked) return x + step * moved;
  }
  return x;
}

/** How far compression can leave a faint halo outside lettering, in pixels. */
const HALO = 3;

/** Whether a strip holds only a few faint marks on the background: a halo, not something of its own. */
function hasHalo(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, paper: Rgb): boolean {
  const data = context.getImageData(x, y, width, height).data;
  let most = 0;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const off = distance([data[i], data[i + 1], data[i + 2]], paper);
    most = Math.max(most, off);
    sum += off;
  }
  return most > 24 && most <= 96 && sum / (width * height) < 14;
}

export function eraseRegions(context: CanvasRenderingContext2D, regions: EraseRegion[]): void {
  const canvas = context.canvas;
  for (const region of regions) {
    let x0 = Math.max(0, Math.floor(region.x));
    let y0 = Math.max(0, Math.floor(region.y));
    let x1 = Math.min(canvas.width, Math.ceil(region.x + region.width));
    let y1 = Math.min(canvas.height, Math.ceil(region.y + region.height));
    if (x1 > x0 && y1 > y0) {
      for (let step = 0; step < HALO && y0 > 0 && hasHalo(context, x0, y0 - 1, x1 - x0, 1, region.paper); step += 1) y0 -= 1;
      for (let step = 0; step < HALO && y1 < canvas.height && hasHalo(context, x0, y1, x1 - x0, 1, region.paper); step += 1) y1 += 1;
    }
    if (region.dotted && x1 > x0 && y1 > y0) {
      x0 = toGap(context, x0, y0, y1 - y0, -1, region.paper);
      x1 = toGap(context, x1 - 1, y0, y1 - y0, 1, region.paper) + 1;
    }
    const width = x1 - x0;
    const height = y1 - y0;
    if (width < 1 || height < 1) continue;

    // Fetch well beyond the box: the fill mirrors the grain of the clean
    // paper just outside each edge (below), and a pixel deep inside the box
    // mirrors farthest. Three pixels would only reach the halo.
    const margin = Math.min(72, Math.ceil(Math.min(width, height) / 2) + 4);
    const left = Math.max(0, x0 - margin);
    const top = Math.max(0, y0 - margin);
    const image = context.getImageData(
      left,
      top,
      Math.min(canvas.width, x1 + margin) - left,
      Math.min(canvas.height, y1 + margin) - top,
    );
    const pixel = (x: number, y: number): Rgb => {
      const i = ((y - top) * image.width + (x - left)) * 4;
      return [image.data[i], image.data[i + 1], image.data[i + 2]];
    };

    if (region.onlyInk) {
      // Take out only the ink itself: pixels near the ink's colour are filled
      // from their neighbours, layer by layer, and every other pixel — the
      // pattern of the paper included — is left standing. A box taken out
      // whole on patterned paper comes back smooth and washed where the
      // words were, which is plainer than the words were.
      const limit = distance(region.ink, region.paper) * 0.48;
      const vals = new Float32Array(width * height * 3);
      const mask = new Uint8Array(width * height);
      const filled = new Uint8Array(width * height);
      let masked = 0;
      for (let j = 0; j < height; j += 1) {
        for (let i = 0; i < width; i += 1) {
          const at = ((y0 + j - top) * image.width + (x0 + i - left)) * 4;
          const o = (j * width + i) * 3;
          vals[o] = image.data[at];
          vals[o + 1] = image.data[at + 1];
          vals[o + 2] = image.data[at + 2];
          if (distance([vals[o], vals[o + 1], vals[o + 2]], region.ink) < limit) {
            mask[j * width + i] = 1;
            masked += 1;
          } else {
            filled[j * width + i] = 1;
          }
        }
      }
      if (masked > 0 && masked < width * height * 0.85) {
        const updates: number[] = [];
        let remaining = masked;
        for (let pass = 0; remaining > 0 && pass <= width + height; pass += 1) {
          updates.length = 0;
          for (let j = 0; j < height; j += 1) {
            for (let i = 0; i < width; i += 1) {
              const idx = j * width + i;
              if (filled[idx]) continue;
              let r = 0;
              let g = 0;
              let b = 0;
              let n = 0;
              const around: Array<[number, number]> = [
                [i - 1, j],
                [i + 1, j],
                [i, j - 1],
                [i, j + 1],
              ];
              for (const [x, y] of around) {
                if (x < 0 || y < 0 || x >= width || y >= height || !filled[y * width + x]) continue;
                const o = (y * width + x) * 3;
                r += vals[o];
                g += vals[o + 1];
                b += vals[o + 2];
                n += 1;
              }
              if (n) updates.push(idx, r / n, g / n, b / n);
            }
          }
          if (!updates.length) break;
          for (let u = 0; u < updates.length; u += 4) {
            const idx = updates[u];
            const o = idx * 3;
            vals[o] = updates[u + 1];
            vals[o + 1] = updates[u + 2];
            vals[o + 2] = updates[u + 3];
            if (!filled[idx]) {
              filled[idx] = 1;
              remaining -= 1;
            }
          }
        }
        // The grain of the paper just outside the box, laid over the filled
        // ink as the whole-box fill below lays it over its own.
        const lightAt = (x: number, y: number) => {
          const [r, g, b] = pixel(x, y);
          return 0.299 * r + 0.587 * g + 0.114 * b;
        };
        const steps: number[] = [];
        for (const y of [y0 - 2, y1 + 1]) {
          if (y < 0 || y >= canvas.height) continue;
          for (let x = x0; x + 2 < x1; x += 1) steps.push(Math.abs(lightAt(x + 2, y) - lightAt(x, y)));
        }
        steps.sort((a, b) => a - b);
        const grain = Math.min(8, steps[steps.length >> 1] ?? 0);
        let seed = 2463534242;
        const random = () => {
          seed ^= seed << 13;
          seed ^= seed >>> 17;
          seed ^= seed << 5;
          return (seed >>> 0) / 0xffffffff - 0.5;
        };
        for (let j = 0; j < height; j += 1) {
          for (let i = 0; i < width; i += 1) {
            const idx = j * width + i;
            const at = ((y0 + j - top) * image.width + (x0 + i - left)) * 4;
            const o = idx * 3;
            const jitter = mask[idx] ? (random() + random()) * grain * 2.5 : 0;
            image.data[at] = vals[o] + jitter;
            image.data[at + 1] = vals[o + 1] + jitter;
            image.data[at + 2] = vals[o + 2] + jitter;
            image.data[at + 3] = 255;
          }
        }
        context.putImageData(image, left, top);
        continue;
      }
    }

    // The middle value of three pixels stepping away from the box.
    const sample = (x: number, y: number, dx: number, dy: number): Rgb => {
      const found: Rgb[] = [];
      for (let step = 1; step <= 3; step += 1) {
        const px = x + dx * step;
        const py = y + dy * step;
        if (px >= 0 && py >= 0 && px < canvas.width && py < canvas.height) found.push(pixel(px, py));
      }
      if (found.length === 0) return region.paper;
      const middle = [0, 1, 2].map((c) => found.map((p) => p[c]).sort((a, b) => a - b)[found.length >> 1]) as Rgb;
      if (distance(middle, region.ink) < distance(middle, region.paper)) return region.paper;
      return middle;
    };
    const radius = Math.max(2, Math.round(Math.min(width, height) * 0.12));
    const above = smooth(Array.from({ length: width }, (_, i) => sample(x0 + i, y0, 0, -1)), radius);
    const below = smooth(Array.from({ length: width }, (_, i) => sample(x0 + i, y1 - 1, 0, 1)), radius);
    const before = smooth(Array.from({ length: height }, (_, j) => sample(x0, y0 + j, -1, 0)), radius);
    const after = smooth(Array.from({ length: height }, (_, j) => sample(x1 - 1, y0 + j, 1, 0)), radius);

    // Match the grain of the surroundings so the patch doesn't look flat. The
    // usual step between near pixels around the box gauges it; edges are few.
    const light = (x: number, y: number) => {
      const [r, g, b] = pixel(x, y);
      return 0.299 * r + 0.587 * g + 0.114 * b;
    };
    const steps: number[] = [];
    for (const y of [y0 - 2, y1 + 1]) {
      if (y < 0 || y >= canvas.height) continue;
      for (let x = x0; x + 2 < x1; x += 1) steps.push(Math.abs(light(x + 2, y) - light(x, y)));
    }
    for (const x of [x0 - 2, x1 + 1]) {
      if (x < 0 || x >= canvas.width) continue;
      for (let y = y0; y + 2 < y1; y += 1) steps.push(Math.abs(light(x, y + 2) - light(x, y)));
    }
    steps.sort((a, b) => a - b);
    const grain = Math.min(8, steps[steps.length >> 1] ?? 0);
    let seed = 2463534242;
    const random = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 0xffffffff - 0.5;
    };

    // The fetched picture softened: a donor pixel minus this is its grain —
    // fibre, tooth and print texture, correlated over a few pixels, which is
    // what a flat fill lacks beside rough paper. Skipped for huge fetches.
    let blurred: Float32Array | null = null;
    if (image.width * image.height <= 6_000_000) {
      blurred = new Float32Array(image.width * image.height * 3);
      const radius = 2;
      for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
          const out = (y * image.width + x) * 3;
          for (let dj = -radius; dj <= radius; dj += 1) {
            const yy = Math.min(image.height - 1, Math.max(0, y + dj));
            for (let di = -radius; di <= radius; di += 1) {
              const xx = Math.min(image.width - 1, Math.max(0, x + di));
              const at = (yy * image.width + xx) * 4;
              for (let c = 0; c < 3; c += 1) blurred[out + c] += image.data[at + c];
            }
          }
          for (let c = 0; c < 3; c += 1) blurred[out + c] /= (radius * 2 + 1) ** 2;
        }
      }
    }

    const drawn = region.inkOnly ? context.getImageData(left, top, image.width, image.height) : null;
    for (let j = 0; j < height; j += 1) {
      for (let i = 0; i < width; i += 1) {
        const wt = 1 / (j + 1) ** 2;
        const wb = 1 / (height - j) ** 2;
        const wl = region.dotted ? 0 : 1 / (i + 1) ** 2;
        const wr = region.dotted ? 0 : 1 / (width - i) ** 2;
        const total = wt + wb + wl + wr;
        const jitter = (random() + random()) * grain * 2.5;
        // The grain of the paper mirrored across the nearest edge: the pixel
        // as far outside the box as this one is inside, minus its own local
        // average. At the edge it is the neighbouring pixel's tooth, so the
        // fill meets the paper seamlessly; deeper in it fades, since far
        // mirrors repeat structure rather than texture. A donor that is
        // itself ink, or strongly coloured, contributes little: it would
        // ghost a neighbouring letter or stamp stroke into the box.
        let residual: Rgb = [0, 0, 0];
        let strength = 0;
        if (blurred) {
          const dt = j;
          const db = height - 1 - j;
          const dl = i;
          const dr = width - 1 - i;
          let donorX = x0 + i;
          let donorY = y0 + j;
          let deep = 0;
          if (dt <= db && dt <= dl && dt <= dr) {
            donorY = y0 - 1 - j;
            deep = dt;
          } else if (db <= dl && db <= dr) {
            donorY = y1 + db;
            deep = db;
          } else if (dl <= dr) {
            donorX = x0 - 1 - i;
            deep = dl;
          } else {
            donorX = x1 + dr;
            deep = dr;
          }
          const fi = donorX - left;
          const fj = donorY - top;
          if (fi >= 0 && fj >= 0 && fi < image.width && fj < image.height) {
            const atDonor = (fj * image.width + fi) * 4;
            const donor: Rgb = [image.data[atDonor], image.data[atDonor + 1], image.data[atDonor + 2]];
            const atBlur = (fj * image.width + fi) * 3;
            residual = [donor[0] - blurred[atBlur], donor[1] - blurred[atBlur + 1], donor[2] - blurred[atBlur + 2]];
            // A donor contributes only from clean paper: itself ink, or in a
            // neighbourhood the softened copy shows is not paper (a letter
            // stands within a couple of pixels), mirroring it would ghost
            // that letter — reversed — into the box. Dead donor, flat fill.
            const donorInk = distance(donor, region.ink);
            const donorPaper = distance(donor, region.paper);
            const blurredPaper = distance(
              [blurred[atBlur], blurred[atBlur + 1], blurred[atBlur + 2]],
              region.paper,
            );
            strength =
              donorInk < donorPaper ? (donorInk < 90 ? 0 : 0.15) : blurredPaper < 90 ? 1 : 0;
            if (strength === 0) {
              // Slide along the edge for a clean donor instead of giving up
              // the grain: the nearest paper pixels sideways keep the tooth
              // without mirroring the letter that made this spot unclean.
              const horizontal = donorY !== y0 + j;
              for (let step = 1; step <= 10 && strength === 0; step += 1) {
                for (const sign of [-1, 1] as const) {
                  const ci = horizontal ? fi + sign * step : fi;
                  const cj = horizontal ? fj : fj + sign * step;
                  if (ci < 0 || cj < 0 || ci >= image.width || cj >= image.height) continue;
                  const atClean = (cj * image.width + ci) * 4;
                  const clean: Rgb = [image.data[atClean], image.data[atClean + 1], image.data[atClean + 2]];
                  const cleanBlur = (cj * image.width + ci) * 3;
                  if (
                    distance(clean, region.paper) < distance(clean, region.ink) &&
                    distance([blurred[cleanBlur], blurred[cleanBlur + 1], blurred[cleanBlur + 2]], region.paper) < 90
                  ) {
                    residual = [
                      clean[0] - blurred[cleanBlur],
                      clean[1] - blurred[cleanBlur + 1],
                      clean[2] - blurred[cleanBlur + 2],
                    ];
                    strength = 1;
                    break;
                  }
                }
              }
            }
            // Damp a donor far more coloured than the paper itself — a stamp
            // or seal stroke — but not one merely as coloured as a patterned
            // paper already is: there the colour is the pattern, and muting
            // it is what left patches looking washed and blurry.
            if (Math.max(...donor) - Math.min(...donor) > Math.max(...region.paper) - Math.min(...region.paper) + 55) strength *= 0.4;
            strength /= 1 + deep * 0.02;
          }
        }
        const at = ((y0 + j - top) * image.width + (x0 + i - left)) * 4;
        for (let c = 0; c < 3; c += 1) {
          const base = (above[i][c] * wt + below[i][c] * wb + before[j][c] * wl + after[j][c] * wr) / total;
          // The mirrored grain is amplified a little: the interpolated base
          // is smooth by construction, and at full strength the patch beside
          // rough paper measured visibly softer than its surroundings.
          image.data[at + c] = base + residual[c] * strength * 1.5 + jitter * (strength > 0 ? 0.35 : 1);
        }
        image.data[at + 3] = 255;
      }
    }
    if (drawn && region.inkOnly) keepInk(image, drawn, x0, y0, width, height, region);
    context.putImageData(image, left, top);
  }
}

/**
 * Take out only the letters in a region, word by word, and leave the paper
 * printed in the same style alone. How much ink each pixel had tells the two
 * apart; it is cleared as far as the letters stand in the parts given.
 */
function keepInk(image: ImageData, drawn: ImageData, x0: number, y0: number, width: number, height: number, region: EraseRegion): void {
  const { paper, ink, inkOnly } = region;
  const all = Math.max(1, distance(paper, ink));
  const near = Math.max(24, all * 0.22);
  const full = Math.max(near + 24, all * 0.62);
  const had = new Float32Array(width * height);
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width; i += 1) {
      const at = ((y0 + j) * image.width + x0 + i) * 4;
      const level = distance([drawn.data[at], drawn.data[at + 1], drawn.data[at + 2]], paper);
      had[j * width + i] = Math.min(1, Math.max(0, (level - near) / (full - near)));
    }
  }
  // Every pixel within two of a letter is cleared as much as it was ink: the letter's own edge goes too.
  const reach = new Float32Array(width * height);
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width; i += 1) {
      let best = 0;
      for (let dj = -2; dj <= 2 && best < 1; dj += 1) {
        for (let di = -2; di <= 2; di += 1) {
          const y = j + dj;
          const x = i + di;
          if (Math.abs(di) + Math.abs(dj) > 2 || x < 0 || y < 0 || x >= width || y >= height) continue;
          const inside = (inkOnly ?? []).some((box) => x0 + x >= box.x && x0 + x < box.x + box.width && y0 + y >= box.y && y0 + y < box.y + box.height);
          if (inside) best = Math.max(best, had[y * width + x]);
        }
      }
      reach[j * width + i] = best;
    }
  }
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width; i += 1) {
      const centre = reach[j * width + i];
      const was = (centre * 2 + (reach[j * width + i - 1] ?? centre) + (reach[j * width + i + 1] ?? centre) + (reach[(j - 1) * width + i] ?? centre) + (reach[(j + 1) * width + i] ?? centre)) / 6;
      if (was <= 0) continue;
      const at = ((y0 + j) * image.width + x0 + i) * 4;
      const rest = 1 - was;
      for (let c = 0; c < 3; c += 1) image.data[at + c] = drawn.data[at + c] * rest + image.data[at + c] * was;
    }
  }
}
