"use client";

/**
 * Text recognition with Tesseract, served from this app (see
 * scripts/vendor-assets.mjs) so no page image goes to a third party.
 */
import type { Worker } from "tesseract.js";
import { findClusters, findLeaders, inkMap, type Box, type InkMap } from "./inkmap";

export type OcrBox = Box;

export type OcrWord = { text: string; confidence: number; box: OcrBox };

export type OcrLine = {
  text: string;
  confidence: number;
  box: OcrBox;
  words: OcrWord[];
  /** How far the baseline drops per pixel to the right: a tilted scan. */
  slope: number;
};

export type Reading = {
  lines: OcrLine[];
  /** Rows of dot leaders, which are part of the picture and not the text. */
  leaders: OcrBox[];
};

export async function createOcrWorker(onProgress?: (status: string, progress: number) => void): Promise<Worker> {
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    workerPath: "/vendor/tesseract/worker.min.js",
    corePath: "/vendor/tesseract/core",
    langPath: "/vendor/tesseract/lang",
    logger: (message) => onProgress?.(message.status, message.progress),
  });
  // Pictures rarely say their resolution; without a figure Tesseract warns.
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, user_defined_dpi: "300" });
  return worker;
}

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

const boxOf = (words: OcrWord[]): OcrBox => ({
  x0: Math.min(...words.map((word) => word.box.x0)),
  y0: Math.min(...words.map((word) => word.box.y0)),
  x1: Math.max(...words.map((word) => word.box.x1)),
  y1: Math.max(...words.map((word) => word.box.y1)),
});

/**
 * A name and its price at opposite ends of a row are two things to edit, so
 * split a line wherever the gap is far wider than a space.
 */
function columns(words: OcrWord[]): OcrWord[][] {
  const height = middle(words.map((word) => word.box.y1 - word.box.y0));
  const parts: OcrWord[][] = [[words[0]]];
  for (const word of words.slice(1)) {
    const part = parts[parts.length - 1];
    if (word.box.x0 - part[part.length - 1].box.x1 > height * 1.6) parts.push([word]);
    else part.push(word);
  }
  return parts;
}

type Symbols = Array<{ text: string; bbox: OcrBox }>;

/** The widest run of columns between `from` and `to` holding nothing but background. */
function blankRun(pixels: ImageData, from: number, to: number): number {
  const { data, width, height } = pixels;
  // The top corner stands in for the background: lines are read with their box.
  const paper = [data[0], data[1], data[2]];
  let widest = 0;
  let run = 0;
  for (let x = Math.max(0, from); x < Math.min(width, to); x += 1) {
    let blank = true;
    for (let y = 0; y < height && blank; y += 1) {
      const i = (y * width + x) * 4;
      blank = Math.abs(data[i] - paper[0]) + Math.abs(data[i + 1] - paper[1]) + Math.abs(data[i + 2] - paper[2]) < 96;
    }
    run = blank ? run + 1 : 0;
    widest = Math.max(widest, run);
  }
  return widest;
}

/**
 * Small print is sometimes read with a space missing ("9to"). Where letters
 * stand as far apart as this line's words do, they are two words. Recognition
 * only places letters roughly, so the gap is checked in the picture itself.
 */
function parted(words: Array<OcrWord & { symbols: Symbols }>, line: OcrBox, image: HTMLCanvasElement): OcrWord[] {
  const gaps = words.slice(1).map((word, i) => word.box.x0 - words[i].box.x1);
  if (gaps.length === 0) return words;
  const height = line.y1 - line.y0;
  const wide = Math.max(middle(gaps) * 0.75, height * 0.2);
  let pixels: ImageData | null = null;
  const apart = (a: OcrBox, b: OcrBox) => {
    if (b.x0 - a.x1 < wide) return false;
    pixels ??= image
      .getContext("2d", { willReadFrequently: true })!
      .getImageData(line.x0 - 2, line.y0 - 2, line.x1 - line.x0 + 4, height + 4);
    return blankRun(pixels, Math.round((a.x0 + a.x1) / 2) - line.x0 + 2, Math.round((b.x0 + b.x1) / 2) - line.x0 + 2) >= wide;
  };
  return words.flatMap(({ symbols, ...word }) => {
    // Letters can only be told apart if they spell the word.
    if (symbols.map((symbol) => symbol.text).join("") !== word.text) return [word];
    const parts: Symbols[] = [[symbols[0]]];
    for (const symbol of symbols.slice(1)) {
      const part = parts[parts.length - 1];
      if (apart(part[part.length - 1].bbox, symbol.bbox)) parts.push([symbol]);
      else part.push(symbol);
    }
    if (parts.length === 1) return [word];
    return parts.map((part) => ({
      text: part.map((symbol) => symbol.text).join(""),
      confidence: word.confidence,
      box: boxOf(part.map((symbol) => ({ text: symbol.text, confidence: word.confidence, box: symbol.bbox }))),
    }));
  });
}

/**
 * A recognition line sometimes runs over two printed rows at once (a name
 * and the address under it, say), which no later stage can unpick: its box
 * covers both rows and its words match neither. Split it where the words
 * step down to the next row — side by side on a row, tilt included, their
 * boxes overlap by more than half the shorter height; the next row's don't.
 */
function rowsOf<T extends { box: OcrBox }>(words: T[]): T[][] {
  const rows: T[][] = [];
  for (const word of [...words].sort((a, b) => a.box.x0 - b.box.x0)) {
    const row = rows.find((candidate) => {
      const last = candidate[candidate.length - 1];
      const overlap = Math.min(word.box.y1, last.box.y1) - Math.max(word.box.y0, last.box.y0);
      return overlap > Math.min(word.box.y1 - word.box.y0, last.box.y1 - last.box.y0) * 0.5;
    });
    if (row) row.push(word);
    else rows.push([word]);
  }
  return rows;
}

async function readLines(worker: Worker, image: HTMLCanvasElement): Promise<OcrLine[]> {
  const { data } = await worker.recognize(image, {}, { blocks: true, text: false });
  const lines: OcrLine[] = [];
  for (const block of data.blocks ?? []) {
    for (const group of block.paragraphs) {
      for (const line of group.lines) {
        const found = line.words
          .map((word) => {
            const box = word.bbox;
            let text = word.text.trim();
            // A lone "hyphen" as tall as it is wide is a middle dot.
            if (text === "-" && box.x1 - box.x0 <= (box.y1 - box.y0) * 1.5) text = "·";
            return { text, confidence: word.confidence, box, symbols: (word.symbols ?? []) as Symbols };
          })
          .filter((word) => word.text);
        if (found.length === 0) continue;
        const { x0, y0, x1, y1 } = line.baseline;
        const slope = x1 > x0 ? (y1 - y0) / (x1 - x0) : 0;
        for (const row of rowsOf(found)) {
          for (const words of columns(parted(row, boxOf(row), image))) {
            const text = words.map((word) => word.text).join(" ");
            const strong = words.filter((word) => word.confidence >= 35);
            const strongCharacters = strong.reduce((sum, word) => sum + readable(word.text), 0);
            const confidence = weightedConf(strongCharacters >= readable(text) * 0.5 ? strong : words);
            lines.push({ text, confidence, slope, words, box: boxOf(words) });
          }
        }
      }
    }
  }
  return lines;
}

const readable = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

/** Character-weighted confidence of a set of words. */
function weightedConf(words: OcrWord[]): number {
  const length = words.reduce((sum, word) => sum + word.text.length, 0);
  return length ? words.reduce((sum, word) => sum + word.confidence * word.text.length, 0) / length : 0;
}

/**
 * The words recognition is sure of, how much of the line they carry, and how
 * sure it is of them. One invented token among solid words should neither
 * sink a real line nor drag its confidence down; the weak words stay in the
 * line's text — they are printed there, and can be fixed by hand — they just
 * don't get a vote.
 */
function sureOf(line: OcrLine, floor = 35): { words: OcrWord[]; characters: number; confidence: number } {
  const words = line.words.filter((word) => word.confidence >= floor);
  return {
    words,
    characters: words.reduce((sum, word) => sum + readable(word.text), 0),
    confidence: weightedConf(words.length ? words : line.words),
  };
}

const sureConf = (line: OcrLine) => {
  const sure = sureOf(line);
  return sure.characters >= readable(line.text) * 0.5 ? sure.confidence : 0;
};

/**
 * Whether a reading looks like language rather than recognition noise.
 * Tiny or patterned print makes the engine invent lines — symbol soup,
 * the same letter over and over, consonant strings no word contains —
 * often with confidence to spare. Real lines pass easily: digits, dates
 * and common punctuation are all welcome here.
 */
function cleanText(text: string): boolean {
  const chars = [...text].filter((char) => !/\s/.test(char));
  if (chars.length === 0) return true;
  const welcome = /[\p{L}\p{N}.,:/\-·•'’&()$€£¢%+#@]/u;
  const symbols = chars.filter((char) => !welcome.test(char)).length;
  if (symbols > chars.length * 0.25) return false;
  // The same letter over and over is the engine filling in a blank it
  // cannot actually read.
  if (/([\p{L}])\1{4,}/iu.test(text)) return false;
  // A long word with no vowel and no digit is a string of misread strokes.
  for (const word of text.match(/[\p{L}\p{N}]+/gu) ?? []) {
    const letters = word.replace(/[^\p{L}]/gu, "");
    if (
      letters.length >= 6 &&
      !/\d/.test(word) &&
      !/[aeiouyàâäéèêëïîôöùûü]/iu.test(letters)
    ) {
      return false;
    }
  }
  return true;
}

/** Specks and texture read as very unsure lines; those stay part of the picture. */
function believable(line: OcrLine): boolean {
  const letters = readable(line.text);
  return letters > 0 && !(letters < 3 && line.confidence < 75) && line.confidence >= 50;
}

/** A copy of the picture with boxes filled in with the background around them. */
function covered(image: HTMLCanvasElement, map: InkMap, boxes: OcrBox[], pad: (box: OcrBox) => number): HTMLCanvasElement {
  const copy = document.createElement("canvas");
  copy.width = image.width;
  copy.height = image.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  for (const box of boxes) {
    const by = pad(box);
    const [r, g, b] = map.paper((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2);
    context.fillStyle = `rgb(${r}, ${g}, ${b})`;
    context.fillRect(box.x0 - by, box.y0 - by, box.x1 - box.x0 + by * 2, box.y1 - box.y0 + by * 2);
  }
  return copy;
}

/**
 * The ink alone, black on white. Faint traces of paper grain are cleared, as
 * they can turn "5.10" into "910".
 */
function inkCanvas(map: InkMap, strong = false): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = map.width;
  canvas.height = map.height;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(map.width, map.height);
  for (let i = 0; i < map.ink.length; i += 1) {
    // The strong rendering keeps only the darkest ink, so a faint coloured
    // stamp or seal behind black print drops away entirely.
    const shade = strong
      ? map.ink[i] >= 200
        ? 0
        : 255
      : map.ink[i] < 40
        ? 255
        : Math.min(255, (215 - map.ink[i]) * 1.45);
    image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = shade;
    image.data[i * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/**
 * Black print on white, keeping only near-neutral dark pixels. A coloured
 * stamp or seal overprinted on black print is strongly chromatic where the
 * print is not, so it drops away and the print underneath reads cleanly.
 */
function neutralCanvas(pixels: ImageData, map: InkMap): HTMLCanvasElement {
  const { data, width, height } = pixels;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const [pr, pg, pb] = map.paper(x, y);
      const away = ((pr + pg + pb) - (r + g + b)) / 3;
      const shade =
        chroma > 55 || away <= 12 ? 255 : Math.max(0, 255 - away * 2.4);
      image.data[i] = image.data[i + 1] = image.data[i + 2] = shade;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/**
 * A line that is only a number (with its separators), such as an account
 * line. A stray symbol or two misread among the figures still counts;
 * a letter does not.
 */
const digitLine = (text: string) => {
  const bare = text.replace(/[-\u00b7.,/\s]/g, "");
  const digits = bare.match(/\d/g)?.length ?? 0;
  if (digits < 4 || /\p{L}/u.test(bare)) return false;
  return digits >= bare.length * 0.75;
};

const overlaps = (a: OcrBox, b: OcrBox) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

const sameRow = (a: OcrBox, b: OcrBox) =>
  Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > Math.min(a.y1 - a.y0, b.y1 - b.y0) * 0.5;

/**
 * Read one word or short line on its own: the ink alone, with plenty of room
 * around it, which recognition needs to make out small figures. Expects the
 * worker to be set to read a single line.
 */
async function readAlone(worker: Worker, ink: HTMLCanvasElement, box: OcrBox, size = 40): Promise<OcrLine[]> {
  const height = box.y1 - box.y0;
  const margin = Math.round(height * 0.6);
  const scale = Math.min(4, size / height);
  const crop = document.createElement("canvas");
  crop.width = Math.round((box.x1 - box.x0 + margin * 2) * scale);
  crop.height = Math.round((height + margin * 2) * scale);
  const context = crop.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, crop.width, crop.height);
  const width = box.x1 - box.x0 + 4;
  const at = (margin - 2) * scale;
  context.drawImage(ink, box.x0 - 2, box.y0 - 2, width, height + 4, at, at, width * scale, (height + 4) * scale);

  const back = (found: OcrBox): OcrBox => ({
    x0: Math.round(box.x0 - margin + found.x0 / scale),
    y0: Math.round(box.y0 - margin + found.y0 / scale),
    x1: Math.round(box.x0 - margin + found.x1 / scale),
    y1: Math.round(box.y0 - margin + found.y1 / scale),
  });
  return (await readLines(worker, crop)).map((line) => ({
    ...line,
    box: back(line.box),
    words: line.words.map((word) => ({ ...word, box: back(word.box) })),
  }));
}

/** Among leftovers are icons and stray edges, so these have to be surer than the rest. */
function certain(line: OcrLine): boolean {
  const characters = readable(line.text);
  if (characters === 0) return false;
  // Judged on the words recognition is sure of, which must carry at least
  // half the line: a lone letter among them is nearly always an icon, a
  // sliver or grain; a digit may be a quantity.
  const sure = sureOf(line, 50);
  if (sure.characters === 1 && !/\d/u.test(sure.words.map((word) => word.text).join(""))) return false;
  if (sure.characters < characters * 0.5) return false;
  if (sure.confidence < (sure.characters < 3 ? 85 : 70)) return false;
  // Invented lines from tiny or patterned print read fluently but not like
  // language; short readings keep the stricter confidence gate above.
  return characters < 4 || cleanText(line.text);
}

/**
 * Tiny clusters are where recognition guesses most fluently, so a reading
 * of one must clear a higher bar than certain — and must not be a single
 * repeated character ("0000" off a halftone dot is not a footer).
 */
function tinyCertain(line: OcrLine): boolean {
  if (!certain(line) || sureOf(line, 50).confidence < 82) return false;
  const chars = [...line.text.replace(/\s/g, "")];
  if (chars.length < 4) return false;
  return !chars.every((char) => char === chars[0]);
}

/** Plausible, though not certain: the strict sweeps judge these further. */
function plausible(line: OcrLine): boolean {
  const sure = sureOf(line);
  return sure.characters >= 3 && sure.characters >= readable(line.text) * 0.5 && sure.confidence >= 50;
}

/** An odd size can garble small figures, so an unsure reading gets two more tries. */
async function readLeftover(
  worker: Worker,
  ink: HTMLCanvasElement,
  box: OcrBox,
  accept: (line: OcrLine) => boolean = certain,
): Promise<OcrLine[]> {
  const sizes = [40, 64, 32, 28];
  if (accept !== plausible) {
    for (const size of sizes) {
      const found = (await readAlone(worker, ink, box, size)).filter(accept);
      if (found.length > 0) return found;
    }
    return [];
  }
  // The plausible path judges readings further, here and in the sweep, so
  // every size gets its try and the cleanest reading wins: a stray symbol
  // misread among figures costs more than its confidence gains.
  let best: OcrLine[] = [];
  let bestScore = -Infinity;
  for (const size of sizes) {
    const found = (await readAlone(worker, ink, box, size)).filter(accept);
    for (const line of found) {
      const bare = line.text.replace(/[-\u00b7.,/\s]/g, "");
      const stray = [...bare].filter((char) => !/\d/.test(char)).length;
      const score = line.confidence - stray * 15;
      // A reading this clean will not be beaten by another size: stop
      // paying for tries. (Busy pictures have hundreds of clusters;
      // most reads are spent here.)
      if (line.confidence >= 88 && stray === 0) return found;
      if (score > bestScore) {
        bestScore = score;
        best = found;
      }
    }
  }
  return best;
}

/** The shadow along an edge has a different background to either side of it; a word doesn't. */
function onAnEdge(pixels: ImageData, box: OcrBox): boolean {
  const gap = Math.max(3, Math.round((box.y1 - box.y0) * 0.25));
  const at = (x: number, y: number, c: number) => pixels.data[(y * pixels.width + x) * 4 + c];
  const differences = [0.25, 0.5, 0.75].map((share) => {
    const y = Math.round(box.y0 + (box.y1 - box.y0 - 1) * share);
    const left = Math.max(0, box.x0 - gap);
    const right = Math.min(pixels.width - 1, box.x1 + gap);
    return [0, 1, 2].reduce((sum, c) => sum + Math.abs(at(left, y, c) - at(right, y, c)), 0);
  });
  return differences.sort((a, b) => a - b)[1] > 80;
}

/**
 * A short word gives recognition little to go on. A closer look at each one
 * on its own catches misreadings such as "1" for "11".
 */
async function lookAgain(worker: Worker, ink: HTMLCanvasElement, lines: OcrLine[]): Promise<void> {
  const short = lines.filter((line) => line.words.length === 1 && [...line.text].length <= 4).slice(0, 24);
  for (const line of short) {
    const found = await readAlone(worker, ink, line.box);
    if (found.length !== 1 || found[0].words.length !== 1) continue;
    const [second] = found;
    // Taken only when clearly right: more of the word, or far surer.
    const more = readable(second.text) > readable(line.text);
    if (second.confidence < 85 || second.confidence < line.confidence + (more ? -5 : 10)) continue;
    line.text = second.text;
    line.confidence = second.confidence;
    line.words = [{ ...line.words[0], text: second.text }];
  }
}

/** How long the longer side of a picture is made to find its largest lettering. */
const DISPLAY_SIDE = 480;
/** Lettering at least this tall, in pixels of the picture being read, is looked for that way. */
const DISPLAY = 48;

/**
 * Display lettering, such as a name on a badge, is often taken for a drawing
 * by page reading, and its strokes are wide enough for the ink map to take for
 * background. Shrunk, it reads like any other line.
 */
async function readDisplay(worker: Worker, image: HTMLCanvasElement): Promise<OcrLine[]> {
  const factor = DISPLAY_SIDE / Math.max(image.width, image.height);
  if (factor >= 1) return [];
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(image.width * factor));
  small.height = Math.max(1, Math.round(image.height * factor));
  const context = small.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, small.width, small.height);
  const pixels = context.getImageData(0, 0, small.width, small.height);
  const map = inkMap(pixels, 96);
  const ink = inkCanvas(map);
  const up = (box: OcrBox): OcrBox => ({
    x0: Math.round(box.x0 / factor),
    y0: Math.round(box.y0 / factor),
    x1: Math.round(box.x1 / factor),
    y1: Math.round(box.y1 / factor),
  });
  const found: OcrLine[] = [];
  for (const cluster of findClusters(map, 0.5)) {
    if ((cluster.y1 - cluster.y0) / factor < DISPLAY || onAnEdge(pixels, cluster)) continue;
    const read = (await readLeftover(worker, ink, cluster)).filter((line) => readable(line.text) > 1 && line.confidence >= 80);
    const spanned = read.reduce((sum, line) => sum + (line.box.x1 - line.box.x0), 0);
    if (spanned < (cluster.x1 - cluster.x0) * 0.6) continue;
    for (const line of read) {
      if (line.box.y1 - line.box.y0 < (cluster.y1 - cluster.y0) * 0.5) continue;
      found.push({ ...line, box: up(line.box), words: line.words.map((word) => ({ ...word, box: up(word.box) })) });
    }
  }
  return found;
}

/** Where a line goes to keep reading order: after what is left of it on its row, else before what is right of it or below. */
function place(lines: OcrLine[], line: OcrLine): void {
  let at = -1;
  lines.forEach((other, index) => {
    if (sameRow(other.box, line.box) && other.box.x0 < line.box.x0) at = index + 1;
  });
  if (at < 0) at = lines.findIndex((other) => sameRow(other.box, line.box) || other.box.y0 > line.box.y1);
  lines.splice(at < 0 ? lines.length : at, 0, line);
}

/**
 * Add display lettering the other readings missed. Where they made out only
 * scraps of it, far shorter than it is, the scraps give way.
 */
function addDisplay(lines: OcrLine[], display: OcrLine[]): void {
  const tall = (box: OcrBox) => box.y1 - box.y0;
  for (const line of display) {
    if (tall(line.box) < DISPLAY) continue;
    const under = lines.filter((other) => overlaps(other.box, line.box));
    if (under.some((other) => tall(other.box) > tall(line.box) * 0.6)) continue;
    if (under.reduce((sum, other) => sum + readable(other.text), 0) > readable(line.text)) continue;
    for (const scrap of under) lines.splice(lines.indexOf(scrap), 1);
    place(lines, line);
  }
}

/** The lines of text in a picture, with word boxes in its pixels. */
export async function recognizeLines(worker: Worker, image: HTMLCanvasElement): Promise<Reading> {
  const pixelsOf = (canvas: HTMLCanvasElement) =>
    canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
  const map = inkMap(pixelsOf(image));
  const { marks, runs } = findLeaders(map);
  const clean = marks.length > 0 ? covered(image, map, marks, () => 2) : image;
  const lines = (await readLines(worker, clean)).filter(believable);
  const fromPage = [...lines];

  // Reading a whole page can pass over things that stand alone, such as a
  // column of prices or faint timestamps. Cover what was found and read each
  // thing that is left.
  // Cover the words that were read, not their lines' whole boxes: a box
  // spanning two rows would take the ink of the row under it out with it,
  // and the sweeps below would find that row's letters broken.
  const rest = covered(
    clean,
    map,
    lines.flatMap((line) => line.words.map((word) => word.box)),
    (box) => Math.max(3, (box.y1 - box.y0) * 0.15),
  );
  const restPixels = pixelsOf(rest);
  const left = inkMap(restPixels);
  const leftover = inkCanvas(left);
  const { PSM } = await import("tesseract.js");
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
  // A letter picked out of a button's outline or a shadow is not a word, so
  // clusters on a colour edge are left alone — unless the print is separated
  // from what lies behind it first (the strict sweeps: neutral ink only, then
  // darkest ink only), which drops faint stamps and seals behind black print
  // such as a number over a seal; those readings must then be surer and span
  // more of their cluster.
  const overlapArea = (a: OcrBox, b: OcrBox) => {
    const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    return w > 0 && h > 0 ? w * h : 0;
  };
  const readBoxes: OcrBox[] = [];
  // Clusters the neutral rendering already read plausibly (accepted or not):
  // the darkest-ink rendering would only re-read the same strokes, so the
  // second strict sweep skips them. Clusters it read nothing from — coloured
  // print it excludes — still get their turn there.
  const plausibleBoxes: OcrBox[] = [];
  const sweep = async (
    clusters: OcrBox[],
    canvas: HTMLCanvasElement,
    strict: boolean,
    skipPlausible = false,
    accept?: (line: OcrLine) => boolean,
  ) => {
    for (const cluster of clusters) {
      if (!strict && onAnEdge(restPixels, cluster)) continue;
      const area = (cluster.x1 - cluster.x0) * (cluster.y1 - cluster.y0);
      if (readBoxes.some((box) => overlapArea(box, cluster) >= area * 0.6)) continue;
      if (skipPlausible && plausibleBoxes.some((box) => overlapArea(box, cluster) >= area * 0.6)) continue;
      const found = await readLeftover(worker, canvas, cluster, accept ?? (strict ? plausible : certain));
      if (strict && found.length > 0) plausibleBoxes.push(cluster);
      // Two letters standing taller than wide are an ornament read as text,
      // not a word: genuine lettering a word long is wider than it is tall.
      const notOrnament = (line: OcrLine) =>
        !(
          readable(line.text) <= 2 &&
          line.box.x1 - line.box.x0 < (line.box.y1 - line.box.y0) * 0.6
        );
      const read = (strict
        ? found.filter(
            (line) =>
              readable(line.text) >= 3 &&
              (sureConf(line) >= 85 ||
                (sureConf(line) >= 68 && cleanText(line.text)) ||
                (sureConf(line) >= 60 && digitLine(line.text))),
          )
        : found
      ).filter(notOrnament);
      const spanned = read.reduce((sum, line) => sum + (line.box.x1 - line.box.x0), 0);
      // Strict clusters can swallow a ruled border above and below the
      // lettering, making the cluster far taller than the line; the strict
      // confidence gates above are what keep such clusters honest.
      const tall = read.every(
        (line) => line.box.y1 - line.box.y0 >= (cluster.y1 - cluster.y0) * (strict ? 0.35 : 0.5),
      );
      if (spanned < (cluster.x1 - cluster.x0) * (strict ? 0.75 : 0.6) || !tall) continue;
      let placed = false;
      for (const line of read) {
        if (!lines.some((other) => overlaps(other.box, line.box))) {
          place(lines, line);
          placed = true;
        }
      }
      if (placed) readBoxes.push(cluster);
    }
  };
  await sweep(findClusters(left), leftover, false);
  const strictClusters = findClusters(left, 0.12, 200);
  if (strictClusters.length > 0) {
    await sweep(strictClusters, neutralCanvas(restPixels, left), true);
    await sweep(strictClusters, inkCanvas(left, true), true, true);
  }
  // Fine print too small for the sweeps above, whose clusters start at 10px:
  // covered pages leave it behind and even an enlarged whole-page read can
  // miss low-contrast footnotes, stamps and fine labels. Each tiny leftover
  // cluster is read on its own (enlarged many times over by readAlone), but
  // tiny print is also where recognition invents fluent junk — a licence
  // footer's "reading" off halftone dots, say — so these clusters must be
  // tall enough to have strokes at all, clear of lines already read (their
  // remnants are fragments, not more text), and pass tinyCertain above.
  const tinyClusters = findClusters(left, 0.12, 96, 5, 400)
    .filter((box) => box.y1 - box.y0 >= 6 && box.y1 - box.y0 < 12)
    .filter(
      (box) =>
        !lines.some((line) => {
          const pad = Math.max(2, (line.box.y1 - line.box.y0) * 0.3);
          return overlaps(box, {
            x0: line.box.x0 - pad,
            y0: line.box.y0 - pad,
            x1: line.box.x1 + pad,
            y1: line.box.y1 + pad,
          });
        }),
    )
    .slice(0, 40);
  if (tinyClusters.length > 0) {
    await sweep(tinyClusters, leftover, false, false, tinyCertain);
  }
  if (fromPage.length > 0) {
    await lookAgain(worker, inkCanvas(marks.length > 0 ? inkMap(pixelsOf(clean)) : map), fromPage);
  }
  addDisplay(lines, await readDisplay(worker, clean));
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
  return { lines, leaders: runs };
}
