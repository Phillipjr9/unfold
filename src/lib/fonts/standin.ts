/**
 * The library font that fills in letters a PDF's own font lacks, sized so
 * they sit with the letters around them.
 */
import type { InkWord } from "@/lib/image/match";
import type { DocumentFont } from "./document";
import {
  availableStyle,
  closestFamily,
  libraryFamily,
  libraryFiles,
  matchLibraryFamily,
  registerScaledFace,
  type LibraryFamily,
} from "./library";
import { woffToSfnt } from "./sfnt";

export function standInFor(font: Pick<DocumentFont, "family" | "category" | "lookalike">): LibraryFamily {
  return matchLibraryFamily(font.family) ?? libraryFamily(font.lookalike ?? "") ?? closestFamily(font.category);
}

/** Letters whose shapes differ most from one typeface to the next come first. */
const TELLING = "agRetkQfy2G4MWbsJ7";

/** A word of a registered font as ink, cropped to it, for comparing shapes. */
function inkOf(context: CanvasRenderingContext2D, css: string, text: string): InkWord | null {
  context.font = css;
  const metrics = context.measureText(text);
  const width = Math.ceil(metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) + 4;
  const height = Math.ceil(metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent) + 4;
  if (!(width > 4 && height > 4)) return null;
  context.canvas.width = width;
  context.canvas.height = height;
  context.font = css;
  context.fillText(text, metrics.actualBoundingBoxLeft + 2, metrics.actualBoundingBoxAscent + 2);
  const pixels = context.getImageData(0, 0, width, height).data;
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] < 128) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (right < left) return null;
  const mask = new Float32Array((right - left + 1) * (bottom - top + 1));
  for (let y = top, i = 0; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) mask[i++] = pixels[(y * width + x) * 4 + 3] / 255;
  return { text, mask, width: right - left + 1, height: bottom - top + 1, left: 0, top: 0 };
}

/**
 * The library family whose letters look most like this font's, judged by the
 * letters it does carry. For a font the library doesn't know by name; it must
 * already be registered.
 */
export async function lookalikeFor(font: DocumentFont): Promise<string | undefined> {
  if (!font.bytes || matchLibraryFamily(font.family)) return undefined;
  const has = [...font.chars].map((code) => String.fromCodePoint(code)).filter((char) => /[A-Za-z0-9]/.test(char));
  // Too few to judge by, or nothing missing that would need another font.
  if (has.length < 6 || has.length >= 62) return undefined;
  const rank = (char: string) => (TELLING.includes(char) ? TELLING.indexOf(char) : TELLING.length);
  const letters = has.sort((a, b) => rank(a) - rank(b)).slice(0, 30);
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  const css = `${font.italic ? "italic " : ""}${font.bold ? 700 : 400} 64px "${font.cssName}"`;
  const words = Array.from({ length: Math.ceil(letters.length / 5) }, (_, i) => letters.slice(i * 5, i * 5 + 5).join("")).flatMap(
    (text) => inkOf(context, css, text) ?? [],
  );
  if (words.length === 0) return undefined;
  const { createMatcher } = await import("@/lib/image/match");
  const ranked = await createMatcher().rank(words);
  const alike = ranked.find((match) => match.weight === (font.bold ? 700 : 400) && match.italic === font.italic);
  return (alike ?? ranked[0])?.family.id;
}

type Outlines = {
  unitsPerEm: number;
  glyphForCodePoint(code: number): { bbox: { height: number }; advanceWidth: number };
  hasGlyphForCodePoint(code: number): boolean;
};

/** A shipped font file, opened to be measured. */
async function outlinesOf(url: string): Promise<{ open: (bytes: Uint8Array) => Outlines; file: Outlines } | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  const { default: fontkit } = await import("@pdf-lib/fontkit");
  const open = (bytes: Uint8Array) => fontkit.create(bytes) as unknown as Outlines;
  return { open, file: open(await woffToSfnt(new Uint8Array(await response.arrayBuffer()))) };
}

/**
 * The shipped family that is this font itself, going by its name and by every
 * letter it has being the same width. A PDF's copy has usually lost its
 * kerning; the shipped one still has it.
 */
export async function twinOf(font: DocumentFont): Promise<string | undefined> {
  const family = matchLibraryFamily(font.family);
  if (!font.bytes || !family || family.files || family.name !== font.family) return undefined;
  const style = availableStyle(family, font.bold ? 700 : 400, font.italic);
  if ((style.weight === 700) !== font.bold || style.italic !== font.italic) return undefined;
  const [file] = libraryFiles(family, style.weight, style.italic);
  const loaded = await outlinesOf(file.url);
  if (!loaded) return undefined;
  const own = loaded.open(font.bytes);
  const widthIn = (of: Outlines, code: number) => of.glyphForCodePoint(code).advanceWidth / of.unitsPerEm;
  const shared = [...font.chars].filter((code) => loaded.file.hasGlyphForCodePoint(code));
  if (shared.length < 8) return undefined;
  return shared.every((code) => Math.abs(widthIn(own, code) - widthIn(loaded.file, code)) < 0.0015) ? family.id : undefined;
}

/**
 * How much to scale the stand-in's letters to match the height of this font's:
 * small letters by x-height, capitals and figures by their own height where the
 * two faces differ in that proportion.
 */
export async function standInScales(font: DocumentFont): Promise<{ standScale: number; capScale?: number }> {
  if (!font.bytes) return { standScale: 1 };
  try {
    const family = standInFor(font);
    const weight = font.bold ? 700 : 400;
    const [file] = libraryFiles(family, weight, font.italic);
    const loaded = await outlinesOf(file.url);
    if (!loaded) return { standScale: 1 };
    const own = loaded.open(font.bytes);
    const other = loaded.file;
    /** The scale that brings these letters to this font's height, if it has any of them. */
    const scaleOf = (letters: string) => {
      const ratios = [...letters].flatMap((letter) => {
        const code = letter.codePointAt(0)!;
        if (!font.chars.has(code)) return [];
        const height = (of: Outlines) => of.glyphForCodePoint(code).bbox.height / of.unitsPerEm;
        const ratio = height(own) / height(other);
        return Number.isFinite(ratio) && ratio > 0 ? [ratio] : [];
      });
      if (ratios.length === 0) return undefined;
      const median = ratios.sort((a, b) => a - b)[ratios.length >> 1];
      return Math.round(Math.min(1.2, Math.max(0.85, median)) * 100) / 100;
    };
    // Each letter is measured against the same letter, so round ones serve too.
    const capitals = scaleOf("ABCDEFGHIKLMNOPRSTUVWXYZ") ?? scaleOf("0123456789");
    const small = scaleOf("acemnorsuvwxz") ?? capitals ?? 1;
    const standScale = Math.abs(small - 1) < 0.03 ? 1 : small;
    if (standScale !== 1) registerScaledFace(family, weight, font.italic, standScale);
    if (capitals === undefined || Math.abs(capitals - standScale) < 0.03) return { standScale };
    registerScaledFace(family, weight, font.italic, capitals, true);
    return { standScale, capScale: capitals };
  } catch {
    // Without a measure the stand-in is used at its own size.
  }
  return { standScale: 1 };
}
