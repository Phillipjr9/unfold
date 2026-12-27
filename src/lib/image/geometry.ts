/**
 * How lettering sits in a picture, measured from its own ink: the tilt of its
 * line, and the lean of its upright strokes. A tilted or slanted-looking word
 * must not be taken for italic type.
 */

/** A word or line cut out of the picture: how much each pixel is ink, 0 to 1. */
export type Ink = { mask: Float32Array; width: number; height: number };

/** The angle whose `score` is highest, searched coarsely and then finely. */
function sharpest(reach: number, score: (degrees: number) => number): { angle: number; gain: number } {
  const level = score(0);
  let angle = 0;
  let best = level;
  for (const [step, span] of [
    [1, reach],
    [0.25, 1],
  ]) {
    const around = angle;
    for (let at = around - span; at <= around + span + 1e-9; at += step) {
      const value = score(at);
      if (value > best) [best, angle] = [value, at];
    }
  }
  return { angle, gain: level > 0 ? best / level : 1 };
}

/** Sum of squares of a weighted histogram of positions, split between neighbouring bins. */
function peakedness(positions: Float32Array, weights: Float32Array, count: number, bins: Float32Array): number {
  bins.fill(0);
  const middle = bins.length / 2;
  for (let i = 0; i < count; i += 1) {
    const at = positions[i] + middle;
    const low = Math.floor(at);
    const share = at - low;
    bins[low] += weights[i] * (1 - share);
    bins[low + 1] += weights[i] * share;
  }
  // Smoothed, so that whole-pixel positions, as at no angle at all, gain nothing.
  let sum = 0;
  for (let i = 1; i + 1 < bins.length; i += 1) sum += (bins[i - 1] + bins[i] * 2 + bins[i + 1]) ** 2 / 16;
  return sum;
}

/**
 * The degrees clockwise some lines of lettering run off level: where the tops
 * and feet of their letters line up best. `gain` says how much better than
 * level that is.
 */
export function tiltOf(lines: Ink[]): { angle: number; gain: number } {
  const edges = lines.map(profileOf);
  return sharpest(10, (degrees) => {
    const slope = Math.tan((degrees * Math.PI) / 180);
    return edges.reduce((sum, score) => sum + score(slope), 0);
  });
}

/** A line's top and foot in each column, and how sharply they line up at a slope. */
function profileOf({ mask, width, height }: Ink) {
  const xs: number[] = [];
  const tops: number[] = [];
  const feet: number[] = [];
  for (let x = 0; x < width; x += 1) {
    let top = -1;
    let foot = -1;
    for (let y = 0; y < height; y += 1) {
      if (mask[y * width + x] <= 0.5) continue;
      if (top < 0) top = y;
      foot = y;
    }
    if (top < 0) continue;
    xs.push(x);
    tops.push(top);
    feet.push(foot);
  }
  const positions = new Float32Array(xs.length);
  const weights = new Float32Array(xs.length).fill(1);
  const bins = new Float32Array((height + width) * 2 + 8);
  return (slope: number) =>
    // Tops and feet are different lines, so each is judged among its own.
    [tops, feet].reduce((sum, ends) => {
      for (let i = 0; i < xs.length; i += 1) positions[i] = (ends[i] - (xs[i] - width / 2) * slope) / 2;
      return sum + peakedness(positions, weights, xs.length, bins);
    }, 0);
}

/**
 * The degrees the upright strokes of some words lean to the right at the top,
 * from vertical, found where the left and right edges of the strokes line up
 * best. Null where the lettering can't say: tiny, or with diagonals and no
 * stems, as in "AVA", whose sides line up as well one way as the other.
 */
export function leanOf(words: Ink[]): number | null {
  const edges = words.filter((word) => word.height >= 16).map(edgesOf);
  if (edges.length === 0) return null;
  const score = (degrees: number) => {
    const slope = Math.tan((degrees * Math.PI) / 180);
    return edges.reduce((sum, at) => sum + at(slope), 0);
  };
  const { angle } = sharpest(24, score);
  // Type doesn't lean back, and diagonals lean as much one way as the other.
  if (angle < -2 || (angle > 8 && score(angle) < score(-angle) * 1.4)) return null;
  return angle;
}

/** A word's rising and falling edges, and how sharply they line up at a slope. */
function edgesOf({ mask, width, height }: Ink) {
  const xs: number[] = [];
  const ys: number[] = [];
  const rising: number[] = [];
  const falling: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x <= width; x += 1) {
      const before = x > 0 ? mask[y * width + x - 1] : 0;
      const after = x < width ? mask[y * width + x] : 0;
      const change = after - before;
      if (Math.abs(change) < 0.25) continue;
      xs.push(x);
      ys.push(y);
      rising.push(Math.max(0, change));
      falling.push(Math.max(0, -change));
    }
  }
  const positions = new Float32Array(xs.length);
  const left = Float32Array.from(rising);
  const right = Float32Array.from(falling);
  const bins = new Float32Array((width + height) * 2 + 8);
  return (slope: number) => {
    for (let i = 0; i < xs.length; i += 1) positions[i] = xs[i] + (ys[i] - height / 2) * slope;
    return peakedness(positions, left, xs.length, bins) + peakedness(positions, right, xs.length, bins);
  };
}
