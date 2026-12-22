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

export function eraseRegions(context: CanvasRenderingContext2D, regions: EraseRegion[]): void {
  const canvas = context.canvas;
  for (const region of regions) {
    const x0 = Math.max(0, Math.floor(region.x));
    const y0 = Math.max(0, Math.floor(region.y));
    const x1 = Math.min(canvas.width, Math.ceil(region.x + region.width));
    const y1 = Math.min(canvas.height, Math.ceil(region.y + region.height));
    const width = x1 - x0;
    const height = y1 - y0;
    if (width < 1 || height < 1) continue;

    const left = Math.max(0, x0 - 3);
    const top = Math.max(0, y0 - 3);
    const image = context.getImageData(left, top, Math.min(canvas.width, x1 + 3) - left, Math.min(canvas.height, y1 + 3) - top);
    const pixel = (x: number, y: number): Rgb => {
      const i = ((y - top) * image.width + (x - left)) * 4;
      return [image.data[i], image.data[i + 1], image.data[i + 2]];
    };

    const noise: number[] = [];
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
      noise.push(distance(found[0], middle) / 3);
      return middle;
    };
    const radius = Math.max(2, Math.round(Math.min(width, height) * 0.12));
    const above = smooth(Array.from({ length: width }, (_, i) => sample(x0 + i, y0, 0, -1)), radius);
    const below = smooth(Array.from({ length: width }, (_, i) => sample(x0 + i, y1 - 1, 0, 1)), radius);
    const before = smooth(Array.from({ length: height }, (_, j) => sample(x0, y0 + j, -1, 0)), radius);
    const after = smooth(Array.from({ length: height }, (_, j) => sample(x1 - 1, y0 + j, 1, 0)), radius);

    // Match the grain of the surroundings so the patch doesn't look flat.
    noise.sort((a, b) => a - b);
    const grain = Math.min(6, noise[noise.length >> 1] ?? 0);
    let seed = 2463534242;
    const random = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 0xffffffff - 0.5;
    };

    for (let j = 0; j < height; j += 1) {
      for (let i = 0; i < width; i += 1) {
        const wt = 1 / (j + 1) ** 2;
        const wb = 1 / (height - j) ** 2;
        const wl = 1 / (i + 1) ** 2;
        const wr = 1 / (width - i) ** 2;
        const total = wt + wb + wl + wr;
        const jitter = random() * grain * 2;
        const at = ((y0 + j - top) * image.width + (x0 + i - left)) * 4;
        for (let c = 0; c < 3; c += 1) {
          image.data[at + c] = (above[i][c] * wt + below[i][c] * wb + before[j][c] * wl + after[j][c] * wr) / total + jitter;
        }
        image.data[at + 3] = 255;
      }
    }
    context.putImageData(image, left, top);
  }
}
