"use client";

/**
 * Turn a picture (a JPEG, a PNG, or a scanned PDF page) into editable text
 * blocks: recognise the words, sample their colours, and match their font.
 */
import type { Worker } from "tesseract.js";
import { settleColumns } from "@/lib/fonts/layout";
import { markSignatureBlocks } from "@/lib/signature";
import { clamp, newId } from "@/lib/format";
import {
  canJoinParagraph,
  isFigure,
  joinParagraphLines,
  runningSpace,
  weightedMedianSize,
  type ParagraphDraft,
  type RawLine,
} from "@/lib/pdf/paragraphs";
import type { BlockAlign, BlockStyle, PageState, SourceType, TextBlock } from "@/lib/types";
import { printedOn, unprint, type Printed } from "./bars";
import type { Rgb } from "./erase";
import { tiltOf, type Ink } from "./geometry";
import { inkMap, letterHeight, smallLetterHeight, skewOf, type Pixels } from "./inkmap";
import { createMatcher, faceKey, weightedMedian, type FaceMatch, type InkWord } from "./match";
import type { LibraryFamily } from "@/lib/fonts/library";
import { createOcrWorker, recognizeLines, type OcrBox, type OcrLine } from "./ocr";
import { footing, wordBoxes } from "./words";
import { readBlockStyle } from "./stylefit";

/** Font matching is the slow part; other lines copy their nearest neighbour. */
const MAX_MATCHED_LINES = 48;

type ReadLine = {
  ocr: OcrLine;
  ink: Rgb;
  paper: Rgb;
  /** Every word and where its ink is. */
  places: Array<{ text: string; box: OcrBox }>;
  /** The words with enough ink to compare fonts by. */
  words: InkWord[];
  /** Ink bounds in pixels. */
  box: OcrBox;
  /** Underlines, strikethroughs and highlights printed with it. */
  printed: Printed[];
  ranked: FaceMatch[];
  match: FaceMatch | null;
};

const distance = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const toHex = (color: Rgb) => `#${color.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("")}`;
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
const chroma = (color: Rgb) => Math.max(...color) - Math.min(...color);
/** Another colour altogether, not the same one read a shade lighter. */
const dyed = (a: Rgb, b: Rgb) => distance(a, b) > 110 && Math.max(chroma(a), chroma(b)) > 60;

function pixelAt(pixels: Pixels, x: number, y: number): Rgb {
  const i = (y * pixels.width + x) * 4;
  return [pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]];
}

/** Background from a ring around the line, text from what differs most inside it. */
function colorsOf(pixels: Pixels, box: OcrBox): { ink: Rgb; paper: Rgb } {
  const pad = Math.max(3, Math.round((box.y1 - box.y0) * 0.25));
  const around: Rgb[] = [];
  for (let y = Math.max(0, box.y0 - pad); y < Math.min(pixels.height, box.y1 + pad); y += 1) {
    for (let x = Math.max(0, box.x0 - pad); x < Math.min(pixels.width, box.x1 + pad); x += 1) {
      if (x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1) continue;
      around.push(pixelAt(pixels, x, y));
    }
  }
  // Paper is the dominant coarse colour on the ring's majority-luminance
  // side. Neighbouring lines sit a few pixels away, and their concentrated
  // black can outvote a diffuse patterned paper under a plain mode — picking
  // black as the paper makes the ink sampling return the card itself, so
  // edited words come back white (or pale grey) on patterned pages.
  const luminanceOf = (c: Rgb) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const split = [...around].map(luminanceOf).sort((a, b) => a - b)[around.length >> 1] ?? 128;
  const side = around.filter((c) => (split >= 128 ? luminanceOf(c) >= split : luminanceOf(c) <= split));
  const buckets = new Map<number, { sum: Rgb; count: number }>();
  for (const color of side.length ? side : around) {
    const key = ((color[0] >> 5) << 10) | ((color[1] >> 5) << 5) | (color[2] >> 5);
    const bucket = buckets.get(key) ?? { sum: [0, 0, 0] as Rgb, count: 0 };
    bucket.sum = [bucket.sum[0] + color[0], bucket.sum[1] + color[1], bucket.sum[2] + color[2]];
    bucket.count += 1;
    buckets.set(key, bucket);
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

/** How far a pixel is from the paper towards the ink: 0 paper, 1 ink. */
function inkiness(color: Rgb, ink: Rgb, paper: Rgb): number {
  const axis: Rgb = [ink[0] - paper[0], ink[1] - paper[1], ink[2] - paper[2]];
  const length = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2 || 1;
  return ((color[0] - paper[0]) * axis[0] + (color[1] - paper[1]) * axis[1] + (color[2] - paper[2]) * axis[2]) / length;
}

/** How inked each pixel of a word is, cropped to the ink. */
function inkWord(pixels: Pixels, text: string, box: OcrBox, ink: Rgb, paper: Rgb, pad: number): InkWord | null {
  const x0 = Math.max(0, box.x0 - pad);
  const y0 = Math.max(0, box.y0 - pad);
  const x1 = Math.min(pixels.width, box.x1 + pad);
  const y1 = Math.min(pixels.height, box.y1 + pad);
  const width = x1 - x0;
  const height = y1 - y0;
  if (width < 2 || height < 4) return null;

  const mask = new Float32Array(width * height);
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = clamp((inkiness(pixelAt(pixels, x0 + x, y0 + y), ink, paper) - 0.15) / 0.7, 0, 1);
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
 * Documents use few fonts. Lines of one size and colour share as few faces as
 * will suit them all, so a paragraph isn't set in look-alikes that differ from
 * one line to the next.
 */
function settleFonts(lines: ReadLine[]): void {
  const size = (line: ReadLine) => line.ranked[0].fontSize;
  const ranked = lines.filter((line) => line.ranked.length > 0);
  const groups: ReadLine[][] = [];
  for (const line of [...ranked].sort((a, b) => b.ocr.text.length - a.ocr.text.length)) {
    const group = groups.find(
      // Each face makes its own estimate of the size, so allow for that.
      ([lead]) => Math.abs(size(line) / size(lead) - 1) < 0.2 && distance(line.ink, lead.ink) < 90,
    );
    if (group) group.push(line);
    else groups.push([line]);
  }

  // A face suits a line when it does nearly as well as the line's best. The
  // shorter the line, the less its own shape says, but a change of weight or
  // slant has to be all but a tie.
  const suits = (line: ReadLine, match: FaceMatch) => {
    const [best] = line.ranked;
    const sameStyle = match.weight === best.weight && match.italic === best.italic;
    return best.score - match.score < (sameStyle ? 0.03 + 0.3 / Math.max(4, line.ocr.text.length) : 0.015);
  };
  for (const group of groups) {
    for (let left = group; left.length > 0; ) {
      const totals = new Map<string, number>();
      for (const line of left) {
        for (const match of line.ranked.slice(0, 16).filter((each) => suits(line, each))) {
          const weight = line.ocr.text.length * Math.max(0.1, 1 - (line.ranked[0].score - match.score) / 0.12);
          totals.set(faceKey(match), (totals.get(faceKey(match)) ?? 0) + weight);
        }
      }
      const shared = [...totals].sort((a, b) => b[1] - a[1])[0][0];
      left = left.filter((line) => {
        const agreed = line.ranked.slice(0, 16).find((match) => faceKey(match) === shared);
        if (!agreed || !suits(line, agreed)) return true;
        line.match = agreed;
        return false;
      });
    }
  }

  // Only lettering that read clearly says what families the page uses; a line
  // read in a blur would outvote them all with a guess.
  const used = new Map<string, number>();
  for (const line of ranked) {
    if (line.ranked[0].score < 0.45) continue;
    used.set(line.match!.family.id, (used.get(line.match!.family.id) ?? 0) + line.ocr.text.length);
  }
  const main = new Set([...used].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([id]) => id));
  for (const line of ranked) {
    if (main.has(line.match!.family.id)) continue;
    // Small lettering is easy to mistake, so a near tie goes to a family the page already uses.
    const clear = line.ranked[0].score >= 0.45;
    const near = line.ranked.find(
      (match) => main.has(match.family.id) && line.ranked[0].score - match.score < (clear ? 0.035 : 0.12),
    );
    // A line whose own best is clear keeps its kind: a near tie across kinds is no tie.
    if (near && (!clear || near.family.category === line.ranked[0].family.category)) line.match = near;
  }

  // A short line that carries on a sentence is in that sentence's font, however
  // little its few letters say about it.
  for (const line of ranked) {
    const height = line.box.y1 - line.box.y0;
    const above = ranked.find(
      (other) =>
        other.ocr.text.length > line.ocr.text.length &&
        /[\p{Ll}\p{N},]$/u.test(other.ocr.text.trim()) && /^\p{Ll}/u.test(line.ocr.text.trim()) &&
        line.box.y0 > other.box.y0 && line.box.y0 - other.box.y0 < height * 3.5 &&
        Math.abs(line.box.x0 - other.box.x0) < height && distance(line.ink, other.ink) < 90,
    );
    const same = above && line.ranked.find((match) => faceKey(match) === faceKey(above.match!));
    if (same && line.ranked[0].score - same.score < 0.12) line.match = same;
  }

  for (const group of groups) {
    // Lines of one style are one size; measured alone, each wobbles a little.
    for (const face of new Set(group.map((line) => faceKey(line.match!)))) {
      const alike = group.filter((line) => faceKey(line.match!) === face);
      const common = weightedMedian(alike.map((line) => [line.match!.fontSize, line.ocr.text.length]));
      for (const line of alike) {
        if (Math.abs(line.match!.fontSize / common - 1) < 0.05) line.match = { ...line.match!, fontSize: common };
      }
    }
  }
}

/** The true ink colour, given that a sample only reaches `strength` of the way to it. */
function trueInk({ ink, paper }: ReadLine, strength: number): Rgb {
  const by = 1 / clamp(strength, 0.7, 1);
  return ink.map((value, c) => clamp(paper[c] + (value - paper[c]) * by, 0, 255)) as Rgb;
}

const brightness = ([r, g, b]: Rgb) => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * JPEG keeps colour at half the detail of brightness, so thin coloured strokes
 * look washed out. The colour is only smeared, not lost: for every step in
 * brightness, the total across the line is still the ink's own.
 */
function trueHue(pixels: Pixels, box: OcrBox, ink: Rgb, paper: Rgb, smear: number): Rgb {
  const light = brightness(ink);
  const base = brightness(paper);
  const now = ink.map((value) => value - light);
  const strength = Math.max(...now.map(Math.abs));
  // Only plainly coloured lettering: a tint is as likely to be noise or shadow.
  if (strength < 32) return ink;

  let contrast = 0;
  const total: Rgb = [0, 0, 0];
  for (let y = Math.max(0, box.y0 - smear); y < Math.min(pixels.height, box.y1 + smear); y += 1) {
    for (let x = Math.max(0, box.x0 - smear); x < Math.min(pixels.width, box.x1 + smear); x += 1) {
      const color = pixelAt(pixels, x, y);
      const step = brightness(color) - base;
      contrast += step;
      for (let c = 0; c < 3; c += 1) total[c] += color[c] - paper[c] - step;
    }
  }
  if (contrast * (light - base) <= 0 || Math.abs(contrast) < 500) return ink;

  const hue = total.map((sum, c) => paper[c] - base + (sum / contrast) * (light - base));
  const restored = Math.max(...hue.map(Math.abs));
  // Only ever richer, never another colour: other things may be inside the box.
  const alike = hue.reduce((sum, value, c) => sum + value * now[c], 0) / (Math.hypot(...hue) * Math.hypot(...now));
  if (restored <= strength || alike < 0.97) return ink;
  const limit = Math.min(1, (strength * 2) / restored);
  return hue.map((value) => clamp(light + value * limit, 0, 255)) as Rgb;
}

/**
 * A picture turned by `angle` degrees to read level, and the way back: photos of
 * paper are rarely quite straight, which would spoil every measurement.
 */
function levelled(canvas: HTMLCanvasElement, pixels: Pixels, angle: number) {
  if (angle === 0) {
    const same = (x: number, y: number) => [x, y] as const;
    return { image: canvas, angle, back: same, onto: same };
  }

  const turn = (angle * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const image = document.createElement("canvas");
  image.width = Math.ceil(canvas.width * cos + canvas.height * Math.abs(sin));
  image.height = Math.ceil(canvas.height * cos + canvas.width * Math.abs(sin));
  const context = image.getContext("2d", { willReadFrequently: true })!;
  // The corners turning leaves bare take the colour of the picture's own corner.
  context.fillStyle = `rgb(${pixels.data[0]}, ${pixels.data[1]}, ${pixels.data[2]})`;
  context.fillRect(0, 0, image.width, image.height);
  context.translate(image.width / 2, image.height / 2);
  context.rotate(-turn);
  context.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return {
    image,
    angle,
    onto: (x: number, y: number) =>
      [
        image.width / 2 + (x - canvas.width / 2) * cos + (y - canvas.height / 2) * sin,
        image.height / 2 - (x - canvas.width / 2) * sin + (y - canvas.height / 2) * cos,
      ] as const,
    back: (x: number, y: number) =>
      [
        canvas.width / 2 + (x - image.width / 2) * cos - (y - image.height / 2) * sin,
        canvas.height / 2 + (x - image.width / 2) * sin + (y - image.height / 2) * cos,
      ] as const,
  };
}

/** How inked each pixel of a line's box is. */
function inkOfLine(pixels: Pixels, box: OcrBox): Ink {
  const { ink, paper } = colorsOf(pixels, box);
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const width = Math.max(0, Math.min(pixels.width, Math.ceil(box.x1)) - x0);
  const height = Math.max(0, Math.min(pixels.height, Math.ceil(box.y1)) - y0);
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) mask[y * width + x] = inkiness(pixelAt(pixels, x0 + x, y0 + y), ink, paper);
  }
  return { mask, width, height };
}

/** A reading that is only figures and their separators, such as an account line. */
const cleanDigits = (text: string) => {
  const bare = text.replace(/[-·.,/\s]/g, "");
  return bare.length >= 4 && /^\d+$/.test(bare);
};

/**
 * Turning softens letters a little, so a word read better before it keeps
 * that reading. The same goes for figures read as one word before and split
 * with a stray symbol after: the clean figure reading wins over word pieces.
 */
function surest(lines: OcrLine[], before: OcrLine[], onto: (x: number, y: number) => readonly [number, number]) {
  const earlier = before.flatMap((line) => line.words);
  for (const line of lines) {
    let changed = false;
    for (const word of line.words) {
      const { x0, x1, y0, y1 } = word.box;
      const was = earlier.find(({ box }) => {
        const [x, y] = onto((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2);
        return x >= x0 && x <= x1 && y >= y0 && y <= y1 && Math.abs((box.x1 - box.x0) / (x1 - x0) - 1) < 0.2;
      });
      if (!was || was.text === word.text || was.confidence <= word.confidence) continue;
      [word.text, word.confidence, changed] = [was.text, was.confidence, true];
    }
    for (const was of earlier) {
      if (!cleanDigits(was.text)) continue;
      const corners = [
        [was.box.x0, was.box.y0],
        [was.box.x1, was.box.y0],
        [was.box.x0, was.box.y1],
        [was.box.x1, was.box.y1],
      ].map(([x, y]) => onto(x, y));
      const bx0 = Math.min(...corners.map(([x]) => x));
      const bx1 = Math.max(...corners.map(([x]) => x));
      const by0 = Math.min(...corners.map(([, y]) => y));
      const by1 = Math.max(...corners.map(([, y]) => y));
      const inside = line.words.filter((word) => {
        const cx = (word.box.x0 + word.box.x1) / 2;
        const cy = (word.box.y0 + word.box.y1) / 2;
        return cx >= bx0 && cx <= bx1 && cy >= by0 && cy <= by1;
      });
      if (inside.length < 2) continue;
      if (cleanDigits(inside.map((word) => word.text).join(" "))) continue;
      const box = {
        x0: Math.min(...inside.map((word) => word.box.x0)),
        y0: Math.min(...inside.map((word) => word.box.y0)),
        x1: Math.max(...inside.map((word) => word.box.x1)),
        y1: Math.max(...inside.map((word) => word.box.y1)),
      };
      line.words.splice(line.words.indexOf(inside[0]), inside.length, {
        box,
        text: was.text,
        confidence: was.confidence,
      });
      changed = true;
    }
    if (changed) line.text = line.words.map((word) => word.text).join(" ");
  }
}

/** How far the background runs from a line before something else starts. */
function clearance(pixels: Pixels, box: OcrBox, side: -1 | 1): number {
  let least = Infinity;
  for (const at of [0.3, 0.5, 0.7]) {
    const y = clamp(Math.round(box.y0 + (box.y1 - box.y0) * at), 0, pixels.height - 1);
    const edge = side < 0 ? box.x0 : box.x1 - 1;
    let x = edge + side * Math.max(6, Math.round((box.y1 - box.y0) * 0.2));
    let changes = 0;
    while (x + side >= 0 && x + side < pixels.width && changes < 2) {
      x += side;
      // Compared with just behind, so a gradient doesn't count as an edge.
      changes = distance(pixelAt(pixels, x, y), pixelAt(pixels, x - side * 3, y)) > 36 ? changes + 1 : 0;
    }
    least = Math.min(least, Math.abs(x - edge));
  }
  return least;
}

/**
 * Which edge a block keeps when its words change, judged from what it lines up
 * with: other lines on the page first, then the box it sits in.
 */
function alignmentOf(own: ReadLine[], others: ReadLine[], pixels: Pixels): BlockAlign {
  const edges = (box: OcrBox) => ({ left: box.x0, center: (box.x0 + box.x1) / 2, right: box.x1 });
  const box: OcrBox = {
    x0: Math.min(...own.map((line) => line.box.x0)),
    y0: Math.min(...own.map((line) => line.box.y0)),
    x1: Math.max(...own.map((line) => line.box.x1)),
    y1: Math.max(...own.map((line) => line.box.y1)),
  };
  const height = weightedMedian(own.map((line) => [line.box.y1 - line.box.y0, 1]));

  if (own.length > 1) {
    const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
    const all = own.map((line) => edges(line.box));
    const lefts = spread(all.map((line) => line.left));
    const centers = spread(all.map((line) => line.center));
    const rights = spread(all.map((line) => line.right));
    if (lefts > height * 0.6) {
      if (centers <= height * 0.8) return "center";
      return rights <= height * 0.6 ? "right" : "left";
    }
    if (centers > height * 0.4 || rights > height) return "left";
    // Lines of about one width say nothing, so judge the block as a whole.
  }

  const before = clearance(pixels, box, -1);
  const after = clearance(pixels, box, 1);
  // A label in a button sits in the middle of it.
  if (before < height * 3 && after < height * 3 && Math.abs(before - after) <= height * 0.3 + (before + after) * 0.15) {
    return "center";
  }

  const mine = edges(box);
  const balanced = Math.abs(before - after) <= height * 0.3 + (before + after) * 0.1;
  const votes = { left: 0, center: 0, right: 0 };
  let loose = 0;
  // Figures of one width share both edges, and so does their heading.
  let column = false;
  for (const other of others) {
    const theirs = edges(other.box);
    const flush = (edge: "left" | "right") => Math.abs(theirs[edge] - mine[edge]) <= height * 0.2;
    if (own.length === 1 && flush("right") && (isFigure(own[0].ocr.text) || (flush("left") && isFigure(other.ocr.text)))) {
      column = true;
    }
    const off = (["left", "center", "right"] as const)
      .map((edge) => [edge, Math.abs(theirs[edge] - mine[edge])] as const)
      .sort((a, b) => a[1] - b[1]);
    // Only an edge that matches clearly better than the others tells anything.
    if (off[0][1] > height * 0.35 || off[1][1] <= off[0][1] + height * 0.15) continue;
    // Centres agree by chance far more often than edges do, so unless this line
    // sits centred itself, it takes two exact ones to say so.
    if (off[0][0] !== "center" || balanced) votes[off[0][0]] += 1;
    else if (off[0][1] <= height * 0.15) loose += 1;
  }
  if (loose >= 2) votes.center += loose;
  if (column && votes.left === 0 && box.x0 > pixels.width * 0.45) return "right";
  const most = Math.max(votes.left, votes.center, votes.right);
  if (most > 0) return votes.left === most ? "left" : votes.center === most ? "center" : "right";
  // Balanced clearances alone say nothing about alignment: a line on a
  // card with pictures either side of it is as likely left-set as centred,
  // and left keeps its words on the edge they were printed at.
  return after < before * 0.5 && after < height * 2 ? "right" : "left";
}

/**
 * Whether a paragraph was justified: its full lines end at one edge, and the
 * spaces between their words were widened to get there.
 */
function justifiedText(lines: ReadLine[]): boolean {
  if (lines.length < 2) return false;
  const size = lines[0].match!.fontSize;
  const near = size * 0.2 + 1;
  const inner = lines.slice(0, -1);
  const right = Math.max(...inner.map((line) => line.box.x1));
  const short = (line: ReadLine) => right - line.box.x1;
  // A line that isn't full was ended on purpose, well short of the edge; none passes it.
  if (inner.some((line) => short(line) > near && short(line) < size * 2) || short(lines[lines.length - 1]) < -near) return false;
  // One left edge, but for an indented first line.
  const lefts = lines.slice(1).map((line) => line.box.x0);
  if (Math.max(...lefts) - Math.min(...lefts) > size * 0.6) return false;
  /** The usual space between a line's words, where it has enough to judge by. */
  const gapOf = ({ places }: ReadLine) => {
    const gaps = places.slice(1).map((place, i) => place.box.x0 - places[i].box.x1).sort((a, b) => a - b);
    return gaps.length >= 2 ? [gaps[gaps.length >> 1]] : [];
  };
  const full = inner.filter((line) => short(line) <= near);
  // Lines ending on the very same pixel or two are hardly chance, above all three of them.
  const flush = full.every((line) => short(line) <= Math.max(2, size * 0.1));
  if (flush && full.length >= 3) return true;
  const [natural = Math.min(...lines.flatMap(gapOf))] = gapOf(lines[lines.length - 1]);
  const widest = Math.max(...full.flatMap(gapOf));
  // Two such need only be stretched a little.
  if (flush && full.length === 2 && full.every((line) => gapOf(line).some((gap) => gap >= natural + 0.5))) return true;
  if (full.length >= 2) return widest > natural * 1.12 + 0.5;
  // Two lines say less, so the stretching has to be plain to see.
  return lines.length === 2 && full[0].places.length >= 5 && widest > natural * 1.3 + 0.5;
}

export type ReadProgress = (fraction: number, label: string) => void;

/** Editable blocks for the text in `canvas`, measured in page points. */
export async function readPicture(
  worker: Worker,
  canvas: HTMLCanvasElement,
  pointsPerPixel: number,
  onProgress?: ReadProgress,
  /** How many times larger `canvas` is than the picture itself. */
  enlarged = 1,
): Promise<TextBlock[]> {
  onProgress?.(0, "Reading the words…");
  const whole: Pixels = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
  let level = levelled(canvas, whole, skewOf(inkMap(whole)));
  let { lines: found, leaders } = await recognizeLines(worker, level.image);
  if (found.length === 0) return [];
  // A picture with few words can't show its tilt until they have been found.
  if (level.angle === 0) {
    const tilt = tiltOf(found.map((line) => inkOfLine(whole, line.box)));
    if (Math.abs(tilt.angle) >= 0.75 && tilt.gain >= 1.1) {
      const before = found;
      level = levelled(canvas, whole, tilt.angle);
      ({ lines: found, leaders } = await recognizeLines(worker, level.image));
      if (found.length === 0) return [];
      surest(found, before, level.onto);
      // Lines the levelled reading lost are mapped back and kept: a worse
      // angle can lose a whole line to segmentation, and losing printed
      // words to a second opinion is worse than keeping the first reading.
      const mapped = (box: OcrBox): OcrBox => {
        const corners = [
          [box.x0, box.y0],
          [box.x1, box.y0],
          [box.x0, box.y1],
          [box.x1, box.y1],
        ].map(([x, y]) => level.onto(x, y));
        return {
          x0: Math.min(...corners.map(([x]) => x)),
          x1: Math.max(...corners.map(([x]) => x)),
          y0: Math.min(...corners.map(([, y]) => y)),
          y1: Math.max(...corners.map(([, y]) => y)),
        };
      };
      for (const line of before) {
        const box = mapped(line.box);
        const overlaps = found.some(
          (other) => other.box.x0 < box.x1 && box.x0 < other.box.x1 && other.box.y0 < box.y1 && box.y0 < other.box.y1,
        );
        if (overlaps) continue;
        const carried = { ...line, slope: 0, box, words: line.words.map((word) => ({ ...word, box: mapped(word.box) })) };
        const at = found.findIndex((other) => other.box.y0 > box.y0);
        found.splice(at < 0 ? found.length : at, 0, carried);
      }
    }
  }
  const context = level.image.getContext("2d", { willReadFrequently: true })!;
  const pixels: Pixels = context.getImageData(0, 0, level.image.width, level.image.height);

  // The picture with no underlines or highlights: they would join the letters up.
  const bare: Pixels = { data: new Uint8ClampedArray(pixels.data), width: pixels.width, height: pixels.height };
  const lines: ReadLine[] = [];
  for (const line of found) {
    let { ink, paper } = colorsOf(pixels, line.box);
    const printed = printedOn(pixels, line.box, ink, paper);
    for (const { x0, x1, y0, y1, color, fill } of printed) {
      unprint(bare, { x0, x1, top: () => y0, bottom: () => y1, fill: fill ? color : undefined }, ink, paper);
    }
    if (printed.length) ({ ink, paper } = colorsOf(bare, line.box));
    const boxes = wordBoxes(bare, line.words, line.box, ink, paper);
    const places = line.words.map((word, index) => ({ text: word.text, box: boxes?.[index] ?? word.box }));
    const words = places.flatMap((word) => inkWord(bare, word.text, word.box, ink, paper, boxes ? 0 : 2) ?? []);
    if (words.length === 0) continue;
    lines.push({
      ocr: line,
      ink,
      paper,
      places,
      words,
      printed,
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

  const matcher = createMatcher(enlarged);
  const toMatch = [...lines].sort((a, b) => b.ocr.text.length - a.ocr.text.length).slice(0, MAX_MATCHED_LINES);
  // A page reuses its fonts, and a short line says little about its own, so
  // what longer lines matched is tried on the shorter ones too.
  const seen = new Set<LibraryFamily>();
  for (const [index, line] of toMatch.entries()) {
    onProgress?.(0.4 + (index / toMatch.length) * 0.6, `Matching fonts, line ${index + 1} of ${toMatch.length}…`);
    line.ranked = await matcher.rank(line.words, [...seen]);
    // Say what was found, line by line: the matching is the work, and the
    // picture shows it happening rather than a beam sweeping for form.
    const best = line.ranked[0];
    if (best)
      onProgress?.(
        0.4 + (index / toMatch.length) * 0.6,
        `Matching fonts, line ${index + 1} of ${toMatch.length} — ${best.family.name}${best.italic ? " italic" : ""} ${best.weight === 700 ? "bold" : "regular"}`,
      );
    if (best && seen.size < 6) seen.add(best.family);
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

  // The faces this picture was found to use, said out loud before the beam
  // goes: a picture holds no font file, so these are the closest in the
  // library to what is printed.
  const faceLabel = (match: FaceMatch) => `${match.family.name}${match.italic ? " italic" : ""} ${match.weight === 700 ? "bold" : "regular"}`;
  const foundFaces = [...new Map(lines.flatMap((line) => (line.match ? [[faceKey(line.match), faceLabel(line.match)] as const] : []))).values()];
  if (foundFaces.length)
    onProgress?.(1, `Fonts matched: ${foundFaces.slice(0, 4).join(", ")}${foundFaces.length > 4 ? ` and ${foundFaces.length - 4} more` : ""}`);

  const smear = Math.ceil(2 * enlarged);
  for (const line of lines) {
    if (line.match) {
      // Where the print stands says better than the font does.
      const { match } = line;
      const reach = Math.max(2, match.fontSize * 0.1);
      const under = line.printed.filter((each) => !each.fill && each.y0 > match.baseline - reach);
      const rule = Math.min(Infinity, ...under.map((each) => each.y0));
      const stands = footing(bare, line.box, match.baseline, reach, line.ink, line.paper, rule);
      if (stands !== null) line.match = { ...match, baseline: stands };
      line.ink = trueInk(line, matcher.strength(line.match!, line.words, enlarged));
    }
    line.ink = trueHue(bare, line.box, line.ink, line.paper, smear);
  }

  const byRaw = new Map<RawLine, ReadLine>();
  const raw = lines.flatMap((line): RawLine[] => {
    const { match } = line;
    if (!match) return [];
    // All in the levelled picture, in points.
    const fontSize = match.fontSize * pointsPerPixel;
    const x = match.originX * pointsPerPixel;
    const endX = line.box.x1 * pointsPerPixel;
    const y = match.baseline * pointsPerPixel - fontSize;
    const entry: RawLine = {
      raw: line.ocr.text,
      x,
      y,
      endX,
      level: y,
      height: fontSize,
      fontSize,
      cy: y + fontSize / 2,
      fontFamily: match.family.id,
      fontName: match.family.name,
      bold: match.weight === 700,
      italic: match.italic,
      // Settled block by block once the lines are grouped.
      align: "left",
    };
    byRaw.set(entry, line);
    return [entry];
  });

  const bodySize = weightedMedianSize(raw);
  const running = runningSpace(raw);
  const drafts: ParagraphDraft[] = [];
  for (const line of raw) {
    // Any paragraph so far may be the one this carries on: columns interleave.
    const fits = (draft: ParagraphDraft, align: BlockAlign) =>
      canJoinParagraph({ align, lines: draft.lines.slice(-2).map((each) => ({ ...each, align })) }, { ...line, align }, bodySize, running);
    const home = drafts.findLast((draft) => fits(draft, "left") || fits(draft, "center"));
    if (home) home.lines.push(line);
    else drafts.push({ lines: [line], align: line.align });
  }

  // Back to the picture as it is, still in points.
  const place = (x: number, y: number) => {
    const [px, py] = level.back(x / pointsPerPixel, y / pointsPerPixel);
    return { x: px * pointsPerPixel, y: py * pointsPerPixel };
  };

  /** The edge of the picture `size` clear of its sides, and the words' box kept inside it. */
  const edged = (box: { x: number; right: number }, size: number) => {
    const edge = size;
    const width = box.right - box.x;
    if (width <= 0 || width > pixels.width - edge * 2) return box;
    const x = clamp(box.x, edge, pixels.width - edge - width);
    return { x, right: x + width };
  };

  const blocks = drafts.flatMap((draft): TextBlock[] => {
    const text = joinParagraphLines(draft.lines);
    if (!text) return [];
    const read = draft.lines.map((line) => byRaw.get(line)!);
    const [first] = draft.lines;
    const last = draft.lines[draft.lines.length - 1];
    const fontSize = first.fontSize;
    // Words in a colour of their own, a link say.
    const shades = read.map((line) =>
      line.places.flatMap((place, word) => {
        if (place.text.length < 2) return [];
        const own = colorsOf(bare, place.box);
        const shade = trueHue(bare, place.box, own.ink, own.paper, smear);
        return dyed(shade, read[0].ink) ? [{ word, color: toHex(shade) }] : [];
      }),
    );
    // A block whose box runs off the picture is held inside it, a word's width clear of its sides.
    const held = draft.lines.map((each) => edged({ x: each.x, right: each.endX }, each.fontSize));
    const starts = draft.lines.map((each, index) => place(held[index].x, each.y + each.height));
    const x = Math.min(...starts.map((start) => start.x));
    const right = Math.max(...held.map((box, index) => starts[index].x + box.right - box.x));
    // A line the reader padded out with paper is no wider than its words.
    const inked = draft.lines.map((each, index) => ({
      x0: byRaw.get(each)!.box.x0 * pointsPerPixel + held[index].x - each.x,
      x1: byRaw.get(each)!.box.x1 * pointsPerPixel + held[index].x - each.x,
      level: each.y + each.height,
    }));
    const wordsLeft = Math.min(...inked.map((ink) => place(ink.x0, ink.level).x));
    const wordsRight = Math.max(
      ...inked.map((ink, index) => starts[index].x + ink.x1 - held[index].x),
    );
    const y = starts[0].y - fontSize;
    const lineHeight =
      draft.lines.length > 1 ? clamp((last.y - first.y) / ((draft.lines.length - 1) * fontSize), 0.9, 2.25) : 1.2;
    const spacings = read.map((line) => line.match!.letterSpacing).sort((a, b) => a - b);
    const spacing = clamp(spacings[spacings.length >> 1], -0.05, 0.3);
    const justified = justifiedText(read);
    // The other faces the matcher found plausible for this text, kept so the
    // print itself can be asked again when new words are set in it.
    const candidates = [...new Set([first.fontFamily, ...read[0].ranked.map((each) => each.family.id)])].slice(0, 4);
    const style: BlockStyle = {
      fontSize: round(fontSize),
      // The matched library family, by its own id.
      fontFamily: first.fontFamily,
      fontName: first.fontName,
      letterSpacing: Math.abs(spacing) > 0.012 ? round(spacing, 3) : undefined,
      candidates: candidates.length > 1 ? candidates : undefined,
      bold: first.bold,
      italic: first.italic,
      color: toHex(read[0].ink),
      align: justified ? "left" : alignmentOf(read, lines.filter((line) => !read.includes(line)), pixels),
      lineHeight: round(lineHeight),
      width: round(Math.max(4, wordsRight - wordsLeft)),
    };
    return [
      {
        ...style,
        id: newId("blk"),
        text,
        originalText: text,
        x: round(x),
        y: round(y),
        width: round(Math.max(4, right - x)),
        height: round(Math.max(4, starts[starts.length - 1].y + fontSize * 0.25 - y)),
        background: toHex(read[0].paper),
        isNew: false,
        edited: false,
        ocr: true,
        original: { ...style },
        angle: level.angle || undefined,
        justified: justified || undefined,
        lines: draft.lines.map((line, index) => {
          const { box, places, printed, match } = read[index];
          const height = (box.y1 - box.y0) * pointsPerPixel;
          const baseline = line.y + line.height;
          const start = starts[index];
          // Positions along the line, from where it starts.
          const along = (at: number) => place(at * pointsPerPixel, baseline).x;
          // Dots leading away from the line, on its row and close by.
          const leader = leaders.find(
            (dots) =>
              dots.y1 > box.y0 &&
              dots.y0 < box.y1 &&
              ((dots.x0 >= box.x1 - 4 && dots.x0 - box.x1 <= (box.y1 - box.y0) * 2) ||
                (dots.x1 <= box.x0 + 4 && box.x0 - dots.x1 <= (box.y1 - box.y0) * 2)),
          );
          return {
            text: line.raw,
            x: round(start.x),
            baseline: round(start.y),
            width: round(held[index].right - held[index].x),
            top: round(start.y - (baseline - box.y0 * pointsPerPixel)),
            height: round(height),
            words: places.map((word) => ({
              text: word.text,
              x: round(along(word.box.x0)),
              width: round((word.box.x1 - word.box.x0) * pointsPerPixel),
            })),
            leader: leader ? ([round(along(leader.x0)), round(along(leader.x1))] as [number, number]) : undefined,
            rules: printed.length
              ? printed.map((each) => ({
                  from: round(along(each.x0)),
                  to: round(along(each.x1)),
                  top: round((each.y0 - match!.baseline) / match!.fontSize, 3),
                  bottom: round((each.y1 - match!.baseline) / match!.fontSize, 3),
                  color: toHex(each.color),
                  skips: each.skips,
                }))
              : undefined,
            tints: shades[index].length ? shades[index] : undefined,
          };
        }),
      },
    ];
  });

  // A second opinion on each block's weight and slant, measured from its
  // stems against the faces it was matched to (see `readBlockStyle`): where
  // that reading is clear it overrules the matcher's choice, weight being
  // the easiest thing for ink-matching to miss on small or soft lettering.
  // Level pictures only, where the blocks stand where the reading canvas
  // has them.
  if (level.angle === 0) {
    onProgress?.(1, "Checking each line's weight and slant…");
    const scale = 1 / pointsPerPixel;
    for (const block of blocks) {
      if (block.isNew || !block.lines?.length) continue;
      const reading = await readBlockStyle(context, block, scale, []);
      if (reading.bold === undefined && reading.italic === undefined) continue;
      if (reading.bold !== undefined) block.bold = reading.bold;
      if (reading.italic !== undefined) block.italic = reading.italic;
      if (block.original) {
        if (reading.bold !== undefined) block.original.bold = reading.bold;
        if (reading.italic !== undefined) block.original.italic = reading.italic;
      }
    }
  }
  return blocks;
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
  // The browser's quick default blurs enlarged lettering enough to lose words.
  context.imageSmoothingQuality = "high";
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

/**
 * Whether the picture holds small lettering the first reading would miss:
 * either the usual lettering is small, or — a headline over fine print —
 * the smaller lettering is, even when most letters are large.
 */
function smallPrint(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  const map = inkMap(context.getImageData(0, 0, canvas.width, canvas.height));
  const usual = letterHeight(map);
  if (usual > 0 && usual < 14) return true;
  const small = smallLetterHeight(map);
  return small > 0 && small < 10;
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
  let scale = longest > 3200 ? 3200 / longest : longest < 1400 ? 2 : 1;
  let canvas = drawBitmap(bitmap, scale);
  // Small print in a large picture, as in a desktop screenshot, is read enlarged too.
  if (scale === 1 && smallPrint(canvas)) {
    scale = Math.min(3, 3600 / longest);
    canvas = drawBitmap(bitmap, scale);
  }

  onProgress?.(8, "Starting text recognition…");
  let read = 12;
  const worker = await createOcrWorker((status, progress) => {
    if (status !== "recognizing text") return;
    read = Math.max(read, 12 + Math.round(progress * 30));
    onProgress?.(read, "Reading the words…");
  });
  try {
    const blocks = await readPicture(
      worker,
      canvas,
      width / canvas.width,
      (fraction, label) => onProgress?.(12 + Math.round(fraction * 82), label),
      Math.max(1, scale),
    );
    const image = displayImage(bitmap);
    const page = {
      id: newId("page"),
      sourcePageIndex: 0,
      width: round(width),
      height: round(height),
      background: "#ffffff",
      blocks: blocks.slice(0, 400),
    };
    settleColumns(page);
    markSignatureBlocks([page]);
    return { pages: [page], images: { 0: image } };
  } finally {
    bitmap.close();
    await worker.terminate();
  }
}
