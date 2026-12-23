/**
 * The library font that fills in letters a PDF's own font lacks, sized so
 * they sit with the letters around them.
 */
import type { DocumentFont } from "./document";
import {
  closestFamily,
  libraryFiles,
  matchLibraryFamily,
  registerScaledFace,
  type LibraryFamily,
} from "./library";
import { woffToSfnt } from "./sfnt";

export function standInFor(font: Pick<DocumentFont, "family" | "category">): LibraryFamily {
  return matchLibraryFamily(font.family) ?? closestFamily(font.category);
}

// Letters of x-height, or failing those, of capital height.
const HEIGHTS = ["acemnorsuvwxz", "HIEFTLNZ"];

/** How much to scale the stand-in's letters to match the height of this font's. */
export async function standInScale(font: DocumentFont): Promise<number> {
  if (!font.bytes) return 1;
  try {
    const family = standInFor(font);
    const weight = font.bold ? 700 : 400;
    const [file] = libraryFiles(family, weight, font.italic);
    const response = await fetch(file.url);
    if (!response.ok) return 1;
    const { default: fontkit } = await import("@pdf-lib/fontkit");
    const open = (bytes: Uint8Array) =>
      fontkit.create(bytes) as unknown as {
        unitsPerEm: number;
        glyphForCodePoint(code: number): { bbox: { height: number } };
      };
    const own = open(font.bytes);
    const other = open(await woffToSfnt(new Uint8Array(await response.arrayBuffer())));
    for (const letters of HEIGHTS) {
      const ratios = [...letters].flatMap((letter) => {
        const code = letter.codePointAt(0)!;
        if (!font.chars.has(code)) return [];
        const height = (of: typeof own) => of.glyphForCodePoint(code).bbox.height / of.unitsPerEm;
        const ratio = height(own) / height(other);
        return Number.isFinite(ratio) && ratio > 0 ? [ratio] : [];
      });
      if (ratios.length === 0) continue;
      const median = ratios.sort((a, b) => a - b)[ratios.length >> 1];
      const scale = Math.round(Math.min(1.2, Math.max(0.85, median)) * 100) / 100;
      if (Math.abs(scale - 1) < 0.03) return 1;
      registerScaledFace(family, weight, font.italic, scale);
      return scale;
    }
  } catch {
    // Without a measure the stand-in is used at its own size.
  }
  return 1;
}
