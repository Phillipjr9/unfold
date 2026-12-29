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
  shippedCovers,
  type FontCategory,
  type FontWeight,
  type LibraryFamily,
} from "./library";
import { standInFor } from "./standin";

export type Face =
  | { type: "document"; font: DocumentFont }
  | { type: "library"; family: LibraryFamily; weight: FontWeight; italic: boolean; scale?: number; capitals?: boolean }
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
  /** Letters the PDF showed joined in this font, to be joined again. */
  ligatures?: string[];
};

export type FontChoice = {
  fontFamily: string;
  fontName?: string;
  docFont?: string;
  bold: boolean;
  italic: boolean;
  /** Read from a picture, so the font is an estimate. */
  ocr?: boolean;
  /** Printed with kerning, which the PDF's copy of the font doesn't carry. */
  kerned?: boolean;
  /** In ems. */
  letterSpacing?: number;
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

/**
 * The device face pdf.js renders a built-in PDF font with, where the device
 * has one: the page's own glyphs are that face, so new words set in it match
 * the page letter for letter. The shipped metric twin follows for devices
 * without it.
 */
const STANDARD_DEVICE: Record<StandardFontName, string> = {
  Courier: "Courier New",
  Times: "Times New Roman",
  Helvetica: "Helvetica",
};

const suffix = (weight: FontWeight, italic: boolean) =>
  `${weight === 700 ? " Bold" : ""}${italic ? " Italic" : ""}`;

/** A shipped font behind one of the user's, for characters theirs doesn't have. */
function spareFor(family: LibraryFamily, weight: FontWeight, italic: boolean) {
  if (!family.files) return [];
  const spare = closestFamily(family.category);
  return [{ type: "library" as const, family: spare, ...availableStyle(spare, weight, italic) }];
}

function libraryResult(
  family: LibraryFamily,
  bold: boolean,
  italic: boolean,
  note: string,
  before: Face[] = [],
): ResolvedFont {
  const style = availableStyle(family, bold ? 700 : 400, italic);
  const face: Face = { type: "library", family, ...style };
  const spare = spareFor(family, style.weight, style.italic);
  return {
    faces: [face, ...spare, ...before],
    css: [family, ...spare.map((other) => other.family)]
      .map((entry) => `"${libraryCssName(entry)}"`)
      .concat(GENERIC[family.category])
      .join(", "),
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

/** The first few characters, as the side panel lists them. */
function spelled(codes: number[]): string {
  const listed = codes.slice(0, 8).map((code) => String.fromCodePoint(code)).join(" ");
  return codes.length > 8 ? `${listed} …` : listed;
}

function fromDocument(choice: FontChoice, text: string, font: DocumentFont, fonts: DocumentFont[]): ResolvedFont {
  const resolved = faceFromDocument(choice, text, font, fonts);
  const seen = fonts.filter((other) => other.family === font.family).flatMap((other) => other.ligatures ?? []);
  return seen.length ? { ...resolved, ligatures: [...new Set(seen)] } : resolved;
}

function faceFromDocument(choice: FontChoice, text: string, font: DocumentFont, fonts: DocumentFont[]): ResolvedFont {
  const weight: FontWeight = choice.bold ? 700 : 400;
  const twin = matchLibraryFamily(font.family);
  const stand = standInFor(font);
  const sameFace = (other: DocumentFont) =>
    other.family === font.family && other.bold === choice.bold && other.italic === choice.italic;
  // The block's own font first, then other subsets of the same face.
  const faces = [font, ...fonts.filter((other) => other !== font)].filter(sameFace);
  const embedded = faces.filter((other) => other.embedded);

  if (embedded.length > 0) {
    // Letter by letter: only the ones the PDF's font lacks come from elsewhere.
    const lacking = wantedCodes(text).filter((code) => !embedded.some((other) => other.chars.has(code)));
    const scale = embedded[0].standScale ?? 1;
    const fallback: Face = { type: "library", family: stand, ...availableStyle(stand, weight, choice.italic), scale };
    const capScale = embedded[0].capScale;
    const capitals: Face[] = capScale === undefined ? [] : [{ ...fallback, scale: capScale, capitals: true }];
    const source = stand.files ? "your font file" : twin?.name === font.family ? "DocUnfold's copy of it" : stand.name;
    const spare = spareFor(stand, weight, choice.italic);
    return {
      faces: [...embedded.map((other): Face => ({ type: "document", font: other })), ...capitals, fallback, ...spare],
      css: [
        ...embedded.map((other) => `"${other.cssName}"`),
        ...(capScale === undefined ? [] : [`"${libraryCssName(stand, capScale, true)}"`]),
        `"${libraryCssName(stand, scale)}"`,
        ...spare.map((other) => `"${libraryCssName(other.family)}"`),
        GENERIC[font.category],
      ].join(", "),
      weight,
      italic: choice.italic,
      label: `${font.family}${suffix(weight, choice.italic)}`,
      note:
        lacking.length === 0
          ? "The font embedded in your PDF."
          : `The font embedded in your PDF. Characters it doesn't have come from ${source}: ${spelled(lacking)}`,
      origin: "embedded",
    };
  }

  const standard = faces.find((other) => other.standard)?.standard;
  if (standard) {
    const metric = matchLibraryFamily(standard)!;
    const style = availableStyle(metric, weight, choice.italic);
    return {
      faces: [{ type: "standard", name: standard }, { type: "library", family: metric, ...style }],
      css: `"${STANDARD_DEVICE[standard]}", "${libraryCssName(metric)}", ${GENERIC[metric.category]}`,
      ...style,
      label: `${standard}${suffix(style.weight, style.italic)}`,
      note: `A built-in PDF font. Shown here with your device's ${STANDARD_DEVICE[standard]} where you have one — the face the page itself is rendered in — else ${metric.name}, which has the same letter widths.`,
      origin: "standard",
    };
  }

  const reason =
    faces.length === 0
      ? `This PDF has no ${suffix(weight, choice.italic).trim().toLowerCase() || "regular"} ${font.family}`
      : `${font.family} isn't stored inside this PDF`;
  const substitute = stand.files ? "your font file" : stand.name === font.family ? "DocUnfold's copy" : stand.name;
  return libraryResult(stand, choice.bold, choice.italic, `${reason}, so it uses ${substitute}.`);
}

/** Letters to write in their one-character form, the only way the PDF's own copy of a font joins them. */
export function joinsOf(resolved: ResolvedFont): string[] | undefined {
  if (!resolved.ligatures || resolved.faces[0]?.type !== "document") return undefined;
  for (const face of resolved.faces) if (face.type === "document" && face.font.ligatures) return face.font.ligatures;
  return undefined;
}

export function resolveFont(choice: FontChoice, text: string, fonts: DocumentFont[]): ResolvedFont {
  const resolved = chooseFont(choice, text, fonts);
  // Letter spacing pulls joined letters apart, so spaced text is set without them, as browsers do.
  return choice.letterSpacing && resolved.ligatures ? { ...resolved, ligatures: undefined } : resolved;
}

function chooseFont(choice: FontChoice, text: string, fonts: DocumentFont[]): ResolvedFont {
  const documentFont = choice.docFont ? fonts.find((font) => font.key === choice.docFont) : undefined;
  if (documentFont) {
    const twin = choice.kerned ? libraryFamily(documentFont.twin ?? "") : null;
    if (!twin) return fromDocument(choice, text, documentFont, fonts);
    // The PDF's own copy stays behind it, for any letter ours doesn't have.
    const own = fonts.filter(
      (font) => font.embedded && font.family === documentFont.family && font.bold === choice.bold && font.italic === choice.italic,
    );
    const note = "The font in your PDF, set from DocUnfold's copy of it so its letters stay kerned.";
    const kept = libraryResult(twin, choice.bold, choice.italic, note, own.map((font): Face => ({ type: "document", font })));
    return { ...kept, ligatures: documentFont.ligatures };
  }

  const family = libraryFamilyForKey(choice.fontFamily, choice.fontName);
  if (family) {
    const wanted = getFontLabel(choice.fontFamily, choice.fontName);
    const matched = choice.ocr && (!choice.original || choice.original.fontFamily === choice.fontFamily);
    const lacking = family.chars ? wantedCodes(text).filter((code) => !family.chars!.has(code)) : [];
    const spare = lacking.filter(shippedCovers);
    const gone = lacking.filter((code) => !shippedCovers(code));
    const own = [
      "Your own font file, kept in this browser.",
      spare.length ? `Characters it doesn't have come from ${closestFamily(family.category).name}: ${spelled(spare)}` : "",
      gone.length ? `These can't be exported: ${spelled(gone)}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const note = matched
      ? "The closest match to the picture. New words are built from the picture’s own letters."
      : family.files
        ? own
        : family.id === choice.fontFamily || wanted === family.name
        ? "Included with DocUnfold, so exports match."
        : `Uses ${family.name}, which has the same letter widths as ${wanted}.`;
    const resolved = libraryResult(family, choice.bold, choice.italic, note);
    // A block the PDF named in a built-in font (its own copy not among the
    // document fonts): the page was rendered in the device face for that
    // font, so it draws the new words too, ahead of the metric twin.
    const standard = (["Courier", "Times", "Helvetica"] as StandardFontName[]).find(
      (name) => choice.fontName === name && matchLibraryFamily(name)?.id === family.id,
    );
    return standard ? { ...resolved, css: `"${STANDARD_DEVICE[standard]}", ${resolved.css}` } : resolved;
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
