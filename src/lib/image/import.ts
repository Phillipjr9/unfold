"use client";

/**
 * Turn a picture (a JPEG, a PNG, or a scanned PDF page) into editable text
 * blocks: recognise the words, sample their colours, and match their font.
 */
import type { Worker } from "tesseract.js";
import { clamp, newId } from "@/lib/format";
import { groupParagraphs, joinParagraphLines, weightedMedianSize, type RawLine } from "@/lib/pdf/paragraphs";
import type { BlockAlign, BlockStyle, PageState, SourceType, TextBlock } from "@/lib/types";
import type { Rgb } from "./erase";
import { createMatcher, faceKey, type FaceMatch, type InkWord } from "./match";
import { createOcrWorker, recognizeLines, type OcrBox, type OcrLine } from "./ocr";

/** Font matching is the slow part; other lines copy their nearest neighbour. */
const MAX_MATCHED_LINES = 48;

type Pixels = { data: Uint8ClampedArray; width: number; height: number };

type ReadLine = {
  ocr: OcrLine;
  ink: Rgb;
  paper: Rgb;
  words: InkWord[];
  /** Ink bounds in pixels. */
  box: OcrBox;
  ranked: FaceMatch[];
  match: FaceMatch | null;
};

const distance = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const toHex = (color: Rgb) => `#${color.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("")}`;
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

function pixelAt(pixels: Pixels, x: number, y: number): Rgb {
  const i = (y * pixels.width + x) * 4;
  return [pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]];
}

/** Background from a ring around the line, text from what differs most inside it. */
function colorsOf(pixels: Pixels, box: OcrBox): { ink: Rgb; paper: Rgb } {
  const pad = Math.max(3, Math.round((box.y1 - box.y0) * 0.25));
  const buckets = new Map<number, { sum: Rgb; count: number }>();
  for (let y = Math.max(0, box.y0 - pad); y < Math.min(pixels.height, box.y1 + pad); y += 1) {
    for (let x = Math.max(0, box.x0 - pad); x < Math.min(pixels.width, box.x1 + pad); x += 1) {
      if (x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1) continue;
      const color = pixelAt(pixels, x, y);
      const key = ((color[0] >> 4) << 8) | ((color[1] >> 4) << 4) | (color[2] >> 4);
      const bucket = buckets.get(key) ?? { sum: [0, 0, 0] as Rgb, count: 0 };
      bucket.sum = [bucket.sum[0] + color[0], bucket.sum[1] + color[1], bucket.sum[2] + color[2]];
      bucket.count += 1;
      buckets.set(key, bucket);
    }
  }
  const common = [...buckets.values()].sort((a, b) => b.count - a.count)[0];
  const paper: Rgb = common
    ? [common.sum[0] / common.count, common.sum[1] / common.count, common.sum[2] / common.count]
    : [255, 255, 255];

  const inside: Array<{ color: Rgb; away: number }> = [];
  for (let y = Math.max(0, box.y0); y < Math.min(pixels.height, box.y1); y += 1) {
    for (let x = Math.max(0, box.x0); x < Math.min(pixels.width, box.x1); x += 1) {
      const color = pixelAt(pixels, x, y);
      inside.push({ color, away: distance(color, paper) });
    }
  }
  inside.sort((a, b) => b.away - a.away);
  // The strongest pixels, skipping the very edge of the range (noise, speckle).
  const strongest = inside[Math.floor(inside.length * 0.01)]?.away ?? 0;
  // Only the core of the strokes: soft edges would make the ink look pale.
  const solid = inside.filter((pixel) => pixel.away >= strongest * 0.85);
  if (strongest < 40 || solid.length === 0) {
    const light = distance(paper, [0, 0, 0]) > 380;
    return { ink: light ? [20, 20, 20] : [255, 255, 255], paper };
  }
  const ink = solid.reduce<Rgb>(
    (sum, { color }) => [sum[0] + color[0] / solid.length, sum[1] + color[1] / solid.length, sum[2] + color[2] / solid.length],
    [0, 0, 0],
  );
  return { ink, paper };
}

/** How inked each pixel of a word is, cropped to the ink. */
function inkWord(pixels: Pixels, text: string, box: OcrBox, ink: Rgb, paper: Rgb): InkWord | null {
  const x0 = Math.max(0, box.x0 - 2);
  const y0 = Math.max(0, box.y0 - 2);
  const x1 = Math.min(pixels.width, box.x1 + 2);
  const y1 = Math.min(pixels.height, box.y1 + 2);
  const width = x1 - x0;
  const height = y1 - y0;
  if (width < 2 || height < 4) return null;

  const axis: Rgb = [ink[0] - paper[0], ink[1] - paper[1], ink[2] - paper[2]];
  const length = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2 || 1;
  const mask = new Float32Array(width * height);
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = pixelAt(pixels, x0 + x, y0 + y);
      const t =
        ((color[0] - paper[0]) * axis[0] + (color[1] - paper[1]) * axis[1] + (color[2] - paper[2]) * axis[2]) / length;
      const value = clamp((t - 0.15) / 0.7, 0, 1);
      mask[y * width + x] = value;
      if (value > 0.5) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  if (right < left || bottom < top) return null;

  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;
  const cropped = new Float32Array(cropWidth * cropHeight);
  for (let y = 0; y < cropHeight; y += 1) {
    cropped.set(mask.subarray((top + y) * width + left, (top + y) * width + right + 1), y * cropWidth);
  }
  return { text, mask: cropped, width: cropWidth, height: cropHeight, left: x0 + left, top: y0 + top };
}

/**
 * Documents use few fonts. Lines of one size and colour share the face that
 * suits them best as a group, unless a line clearly prefers its own.
 */
function settleFonts(lines: ReadLine[]): void {
  const size = (line: ReadLine) => line.ranked[0].fontSize;
  const ranked = lines.filter((line) => line.ranked.length > 0);
  const groups: ReadLine[][] = [];
  for (const line of [...ranked].sort((a, b) => b.ocr.text.length - a.ocr.text.length)) {
    const group = groups.find(
      ([lead]) => Math.abs(size(line) / size(lead) - 1) < 0.12 && distance(line.ink, lead.ink) < 90,
    );
    if (group) group.push(line);
    else groups.push([line]);
  }

  for (const group of groups) {
    const totals = new Map<string, number>();
    for (const line of group) {
      const best = line.ranked[0].score;
      for (const match of line.ranked.slice(0, 16)) {
        const weight = line.ocr.text.length * Math.max(0, 1 - (best - match.score) / 0.12);
        totals.set(faceKey(match), (totals.get(faceKey(match)) ?? 0) + weight);
      }
    }
    const shared = [...totals].sort((a, b) => b[1] - a[1])[0]?.[0];
    for (const line of group) {
      const agreed = line.ranked.find((match) => faceKey(match) === shared);
      line.match = agreed && line.ranked[0].score - agreed.score < 0.05 ? agreed : line.ranked[0];
    }
  }
}

function alignmentOf(lines: RawLine[], pageWidth: number): BlockAlign {
  if (lines.length > 1) {
    const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
    const size = lines[0].fontSize;
    const lefts = spread(lines.map((line) => line.x));
    if (lefts > size * 0.8) {
      if (spread(lines.map((line) => (line.x + line.endX) / 2)) < size * 0.8) return "center";
      if (spread(lines.map((line) => line.endX)) < size * 0.6) return "right";
    }
    return "left";
  }
  return lines[0].align;
}

export type ReadProgress = (fraction: number, label: string) => void;

/** Editable blocks for the text in `canvas`, measured in page points. */
export async function readPicture(
  worker: Worker,
  canvas: HTMLCanvasElement,
  pointsPerPixel: number,
  onProgress?: ReadProgress,
): Promise<TextBlock[]> {
  onProgress?.(0, "Reading the words…");
  const found = await recognizeLines(worker, canvas);
  if (found.length === 0) return [];
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  const pixels: Pixels = context.getImageData(0, 0, canvas.width, canvas.height);

  const lines: ReadLine[] = [];
  for (const line of found) {
    const { ink, paper } = colorsOf(pixels, line.box);
    const words = line.words.flatMap((word) => inkWord(pixels, word.text, word.box, ink, paper) ?? []);
    if (words.length === 0) continue;
    lines.push({
      ocr: line,
      ink,
      paper,
      words,
      box: {
        x0: Math.min(...words.map((word) => word.left)),
        y0: Math.min(...words.map((word) => word.top)),
        x1: Math.max(...words.map((word) => word.left + word.width)),
        y1: Math.max(...words.map((word) => word.top + word.height)),
      },
      ranked: [],
      match: null,
    });
  }

  const matcher = createMatcher();
  const toMatch = [...lines].sort((a, b) => b.ocr.text.length - a.ocr.text.length).slice(0, MAX_MATCHED_LINES);
  for (const [index, line] of toMatch.entries()) {
    onProgress?.(0.4 + (index / toMatch.length) * 0.6, `Matching fonts, line ${index + 1} of ${toMatch.length}…`);
    line.ranked = await matcher.rank(line.words);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  settleFonts(lines);
  for (const line of lines) {
    if (line.match) continue;
    const height = line.box.y1 - line.box.y0;
    const nearest = toMatch
      .filter((other) => other.match)
      .sort(
        (a, b) =>
          Math.abs(a.box.y1 - a.box.y0 - height) + distance(a.ink, line.ink) / 8 -
          (Math.abs(b.box.y1 - b.box.y0 - height) + distance(b.ink, line.ink) / 8),
      )[0];
    if (!nearest?.match) continue;
    const match = await matcher.score(nearest.match.family, nearest.match.weight, nearest.match.italic, line.words);
    line.match = match;
  }

  const pageWidth = canvas.width * pointsPerPixel;
  // A scan is rarely quite straight; long lines show by how much.
  const slopes = lines
    .filter((line) => line.box.x1 - line.box.x0 > (line.box.y1 - line.box.y0) * 8)
    .map((line) => line.ocr.slope)
    .sort((a, b) => a - b);
  const tilt = clamp(slopes[slopes.length >> 1] ?? 0, -0.05, 0.05);
  const byRaw = new Map<RawLine, ReadLine>();
  const raw = lines.flatMap((line): RawLine[] => {
    const { match } = line;
    if (!match) return [];
    const fontSize = match.fontSize * pointsPerPixel;
    const x = match.originX * pointsPerPixel;
    const endX = line.box.x1 * pointsPerPixel;
    const y = match.baseline * pointsPerPixel - fontSize;
    const center = (x + endX) / 2;
    const entry: RawLine = {
      raw: line.ocr.text,
      x,
      y,
      endX,
      level: y - tilt * center,
      height: fontSize,
      fontSize,
      cy: y + fontSize / 2,
      fontFamily: match.family.id,
      fontName: match.family.name,
      bold: match.weight === 700,
      italic: match.italic,
      align:
        Math.abs(center - pageWidth / 2) < pageWidth * 0.03 && endX - x < pageWidth * 0.8 && x > pageWidth * 0.1
          ? "center"
          : "left",
    };
    byRaw.set(entry, line);
    return [entry];
  });

  return groupParagraphs(raw, weightedMedianSize(raw)).flatMap((draft): TextBlock[] => {
    const text = joinParagraphLines(draft.lines);
    if (!text) return [];
    const read = draft.lines.map((line) => byRaw.get(line)!);
    const [first] = draft.lines;
    const last = draft.lines[draft.lines.length - 1];
    const fontSize = first.fontSize;
    const x = Math.min(...draft.lines.map((line) => line.x));
    const right = Math.max(...draft.lines.map((line) => line.endX));
    const lineHeight =
      draft.lines.length > 1 ? clamp((last.y - first.y) / ((draft.lines.length - 1) * fontSize), 0.9, 2.25) : 1.2;
    const spacings = read.map((line) => line.match!.letterSpacing).sort((a, b) => a - b);
    const spacing = clamp(spacings[spacings.length >> 1], -0.05, 0.3);
    const style: BlockStyle = {
      fontSize: round(fontSize),
      // The matched library family, by its own id.
      fontFamily: first.fontFamily,
      fontName: first.fontName,
      letterSpacing: Math.abs(spacing) > 0.012 ? round(spacing, 3) : undefined,
      bold: first.bold,
      italic: first.italic,
      color: toHex(read[0].ink),
      align: alignmentOf(draft.lines, pageWidth),
      lineHeight: round(lineHeight),
    };
    return [
      {
        ...style,
        id: newId("blk"),
        text,
        originalText: text,
        x: round(x),
        y: round(first.y),
        width: round(Math.max(4, right - x)),
        height: round(Math.max(4, last.y + fontSize * 1.25 - first.y)),
        background: toHex(read[0].paper),
        isNew: false,
        edited: false,
        ocr: true,
        original: { ...style },
        lines: draft.lines.map((line, index) => {
          const { box } = read[index];
          return {
            text: line.raw,
            x: round(line.x),
            baseline: round(line.y + line.height),
            width: round(line.endX - line.x),
            top: round(box.y0 * pointsPerPixel),
            height: round((box.y1 - box.y0) * pointsPerPixel),
          };
        }),
      },
    ];
  });
}

/** Decode a picture the way it is meant to be seen (EXIF rotation applied). */
export async function decodePicture(data: ArrayBuffer, type: string): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(new Blob([data], { type }), { imageOrientation: "from-image" });
  } catch {
    throw new Error("That picture couldn’t be opened. It may be damaged.");
  }
}

export function drawBitmap(bitmap: ImageBitmap, scale: number, background = "#ffffff"): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Your browser couldn’t create a canvas for this picture.");
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A page no wider than about 900pt, with its shorter side still at least 72pt. */
function pointsPerImagePixel(width: number, height: number): number {
  return Math.max(Math.min(1, 900 / width, 1400 / height), 72 / Math.min(width, height));
}

/** The picture shown in the editor: full quality, but kept to a sensible size. */
export function displayImage(bitmap: ImageBitmap): string {
  return drawBitmap(bitmap, Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height))).toDataURL("image/jpeg", 0.92);
}

export async function analyzeImage(
  data: ArrayBuffer,
  type: SourceType,
  onProgress?: (percent: number, label: string) => void,
): Promise<{ pages: PageState[]; images: Record<number, string> }> {
  onProgress?.(3, "Opening the picture…");
  const bitmap = await decodePicture(data, type);
  if (Math.min(bitmap.width, bitmap.height) < 40) throw new Error("That picture is too small to edit.");
  const pointsPerPixel = pointsPerImagePixel(bitmap.width, bitmap.height);
  const width = bitmap.width * pointsPerPixel;
  const height = bitmap.height * pointsPerPixel;
  if (width > 5000 || height > 5000) throw new Error("That picture is too long and thin to edit.");

  // Recognition works best with lettering a few dozen pixels tall.
  const longest = Math.max(bitmap.width, bitmap.height);
  const scale = longest > 3200 ? 3200 / longest : longest < 1400 ? 2 : 1;
  const canvas = drawBitmap(bitmap, scale);

  onProgress?.(8, "Starting text recognition…");
  const worker = await createOcrWorker((status, progress) => {
    if (status === "recognizing text") onProgress?.(12 + Math.round(progress * 30), "Reading the words…");
  });
  try {
    const blocks = await readPicture(worker, canvas, width / canvas.width, (fraction, label) =>
      onProgress?.(12 + Math.round(fraction * 82), label),
    );
    const image = displayImage(bitmap);
    return {
      pages: [
        {
          id: newId("page"),
          sourcePageIndex: 0,
          width: round(width),
          height: round(height),
          background: "#ffffff",
          blocks: blocks.slice(0, 400),
        },
      ],
      images: { 0: image },
    };
  } finally {
    bitmap.close();
    await worker.terminate();
  }
}
