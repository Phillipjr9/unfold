/**
 * Decide which real font draws a block. The editor, the PDF export and the
 * image export all ask here, so they agree.
 */
import { FONT_LABELS, FONT_STACKS, getFontLabel, getPdfFontName } from "@/lib/format";
import type { DocumentFont, StandardFontName } from "./document";
import {
  availableStyle,
  closestFamily,
  libraryCssName,
  libraryFamily,
  matchLibraryFamily,
  type FontCategory,
  type FontWeight,
  type LibraryFamily,
} from "./library";

export type Face =
  | { type: "document"; font: DocumentFont }
  | { type: "library"; family: LibraryFamily; weight: FontWeight; italic: boolean }
  | { type: "standard"; name: StandardFontName };

export type ResolvedFont = {
  /** The first face draws the text; later ones fill in characters it lacks. */
  faces: Face[];
  css: string;
  weight: FontWeight;
  italic: boolean;
  label: string;
  note: string;
  origin: "embedded" | "library" | "standard" | "system";
};

export type FontChoice = {
  fontFamily: string;
  fontName?: string;
  docFont?: string;
  bold: boolean;
  italic: boolean;
  /** Read from a picture, so the font is an estimate. */
  ocr?: boolean;
  /** The block as it was imported. */
  original?: { fontFamily: string } | null;
};

const GENERIC: Record<FontCategory, string> = {
  sans: "sans-serif",
  serif: "serif",
  mono: "monospace",
  display: "sans-serif",
  script: "cursive",
};

const suffix = (weight: FontWeight, italic: boolean) =>
  `${weight === 700 ? " Bold" : ""}${italic ? " Italic" : ""}`;

function libraryResult(
  family: LibraryFamily,
  bold: boolean,
  italic: boolean,
  note: string,
  before: Face[] = [],
): ResolvedFont {
  const style = availableStyle(family, bold ? 700 : 400, italic);
  const face: Face = { type: "library", family, ...style };
  return {
    faces: [face, ...before],
    css: `"${libraryCssName(family)}", ${GENERIC[family.category]}`,
    ...style,
    label: `${family.name}${suffix(style.weight, style.italic)}`,
    note,
    origin: "library",
  };
}

/** A library family chosen by key ("lora") or by the name it replaces ("calibri"). */
export function libraryFamilyForKey(fontFamily: string, fontName?: string): LibraryFamily | null {
  if (fontFamily === "sans" || fontFamily === "serif" || fontFamily === "mono") {
    return fontName ? matchLibraryFamily(fontName) : null;
  }
  return libraryFamily(fontFamily) ?? matchLibraryFamily(fontFamily) ?? matchLibraryFamily(fontName);
}

function wantedCodes(text: string): number[] {
  return [...new Set([...text.normalize("NFC")].filter((char) => !/\s/.test(char)).map((char) => char.codePointAt(0)!))];
}

function fromDocument(choice: FontChoice, text: string, font: DocumentFont, fonts: DocumentFont[]): ResolvedFont {
  const weight: FontWeight = choice.bold ? 700 : 400;
  const twin = matchLibraryFamily(font.family);
  const stand = twin ?? closestFamily(font.category);
  const sameFace = (other: DocumentFont) =>
    other.family === font.family && other.bold === choice.bold && other.italic === choice.italic;
  // The block's own font first, then other subsets of the same face.
  const faces = [font, ...fonts.filter((other) => other !== font)].filter(sameFace);
  const embedded = faces.filter((other) => other.embedded);

  if (embedded.length > 0) {
    const complete = wantedCodes(text).every((code) => embedded.some((other) => other.chars.has(code)));
    if (!complete && twin) {
      return libraryResult(
        twin,
        choice.bold,
        choice.italic,
        twin.name === font.family
          ? `Your PDF carries only some letters of ${font.family}, so this block uses Unfold's full copy.`
          : `Your PDF carries only some letters of ${font.family}, so this block uses ${twin.name}, which has matching letter widths.`,
      );
    }
    const fallback: Face = { type: "library", family: stand, ...availableStyle(stand, weight, choice.italic) };
    return {
      faces: [...embedded.map((other): Face => ({ type: "document", font: other })), fallback],
      css: [...embedded.map((other) => `"${other.cssName}"`), `"${libraryCssName(stand)}"`, GENERIC[font.category]].join(", "),
      weight,
      italic: choice.italic,
      label: `${font.family}${suffix(weight, choice.italic)}`,
      note: complete
        ? "The font embedded in your PDF."
        : `Letters the embedded ${font.family} doesn't include are shown in ${stand.name}.`,
      origin: "embedded",
    };
  }

  const standard = faces.find((other) => other.standard)?.standard;
  if (standard) {
    const metric = matchLibraryFamily(standard)!;
    const style = availableStyle(metric, weight, choice.italic);
    return {
      faces: [{ type: "standard", name: standard }, { type: "library", family: metric, ...style }],
      css: `"${libraryCssName(metric)}", ${GENERIC[metric.category]}`,
      ...style,
      label: `${standard}${suffix(style.weight, style.italic)}`,
      note: `A built-in PDF font. Shown here with ${metric.name}, which has the same letter widths.`,
      origin: "standard",
    };
  }

  const reason =
    faces.length === 0
      ? `This PDF has no ${suffix(weight, choice.italic).trim().toLowerCase() || "regular"} ${font.family}`
      : `${font.family} isn't stored inside this PDF`;
  const substitute = stand.name === font.family ? "Unfold's copy" : stand.name;
  return libraryResult(stand, choice.bold, choice.italic, `${reason}, so it uses ${substitute}.`);
}

export function resolveFont(choice: FontChoice, text: string, fonts: DocumentFont[]): ResolvedFont {
  const documentFont = choice.docFont ? fonts.find((font) => font.key === choice.docFont) : undefined;
  if (documentFont) return fromDocument(choice, text, documentFont, fonts);

  const family = libraryFamilyForKey(choice.fontFamily, choice.fontName);
  if (family) {
    const wanted = getFontLabel(choice.fontFamily, choice.fontName);
    const matched = choice.ocr && (!choice.original || choice.original.fontFamily === choice.fontFamily);
    const note = matched
      ? "Matched from the picture: the closest font Unfold has."
      : family.id === choice.fontFamily || wanted === family.name
        ? "Included with Unfold, so exports match."
        : `Uses ${family.name}, which has the same letter widths as ${wanted}.`;
    return libraryResult(family, choice.bold, choice.italic, note);
  }

  // A font we don't ship: the device's copy on screen, a built-in font in exports.
  const pdfName = getPdfFontName(choice.fontFamily, choice.fontName);
  const standard: StandardFontName = pdfName === "times" ? "Times" : pdfName === "courier" ? "Courier" : "Helvetica";
  const metric = matchLibraryFamily(standard)!;
  const label = FONT_LABELS[choice.fontFamily] ?? getFontLabel(choice.fontFamily, choice.fontName);
  return {
    faces: [{ type: "standard", name: standard }, { type: "library", family: metric, ...availableStyle(metric, choice.bold ? 700 : 400, choice.italic) }],
    css: FONT_STACKS[choice.fontFamily] ?? `"${choice.fontName ?? choice.fontFamily}", ${GENERIC[metric.category]}`,
    weight: choice.bold ? 700 : 400,
    italic: choice.italic,
    label,
    note: `Uses your device's copy of ${label} if it has one. Exports use ${standard}.`,
    origin: "system",
  };
}
