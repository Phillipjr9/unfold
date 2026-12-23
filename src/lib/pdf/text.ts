"use client";

/**
 * Write text into a PDF with the fonts the editor shows: the document's own
 * embedded fonts, the open library, or a built-in PDF font. Characters a font
 * lacks come from the next one in the chain.
 */
import type { PDFDocument, PDFFont, PDFName, PDFNumber, PDFPage, PDFRef } from "pdf-lib";
import { isCapital, libraryFiles } from "@/lib/fonts/library";
import type { Face, ResolvedFont } from "@/lib/fonts/resolve";
import { keepGlyphs, woffToSfnt } from "@/lib/fonts/sfnt";

type PdfLib = typeof import("pdf-lib");
type Fontkit = Parameters<PDFDocument["registerFontkit"]>[0];

type FontkitFont = {
  postscriptName?: string | null;
  directory: { tables: Record<string, unknown> };
  /** pdf-lib asks this to tell CFF outlines from TrueType ones. */
  cff?: unknown;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  layout(text: string, features?: Record<string, boolean>): {
    glyphs: Array<{ id: number; advanceWidth: number }>;
    positions: Array<{ xAdvance: number }>;
  };
  hasGlyphForCodePoint(code: number): boolean;
};

/** One font file that text can be written with. */
export type PdfFace = {
  /** Size to set this file at, relative to the text's. */
  scale: number;
  /** Collects the glyphs shown, for a font that is trimmed to them. */
  used?: Set<number>;
  has(code: number): boolean;
  /** Width in points, kerning included, letter spacing not. */
  width(text: string, size: number): number;
  /** Fractions of the font size, when the file says. */
  ascent: number | null;
  descent: number | null;
  /** Null for the built-in fonts. */
  layout: FontkitFont | null;
  embed(): Promise<PDFFont>;
};

// Ligatures are off so that searching and copying give back the letters typed.
const FEATURES = { liga: false, clig: false, dlig: false, hlig: false };

const CP1252_EXTRAS = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
function isWinAnsi(code: number): boolean {
  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || CP1252_EXTRAS.has(String.fromCodePoint(code));
}

const INVISIBLE = new Set(["\u00ad", "\u200b", "\u200c", "\u200d", "\ufeff"]);
const LOOKALIKES: Record<string, string> = {
  "\u2010": "-",
  "\u2011": "-",
  "\u2212": "-",
  "→": "->",
  "←": "<-",
  Ł: "L",
  ł: "l",
  Đ: "D",
  đ: "d",
  ı: "i",
};

export type Run = { face: PdfFace; text: string };
export type Prepared = { runs: Run[]; simplified: number };

/** Split a line into runs by the first font that has each character. */
export function prepare(value: string, faces: PdfFace[]): Prepared {
  const runs: Run[] = [];
  let simplified = 0;
  const add = (face: PdfFace, text: string) => {
    const last = runs[runs.length - 1];
    if (last?.face === face) last.text += text;
    else runs.push({ face, text });
  };
  const faceFor = (char: string) => faces.find((face) => face.has(char.codePointAt(0)!));

  for (const char of value.normalize("NFC").replace(/\t/g, " ").replace(/[\r\n]/g, "")) {
    if (INVISIBLE.has(char)) continue;
    const own = faceFor(char);
    if (own) {
      add(own, char);
      continue;
    }
    // Subsets often have no space; the next font's will do.
    if (/\s/.test(char)) {
      add(faceFor(" ") ?? faces[faces.length - 1], " ");
      continue;
    }
    const near = LOOKALIKES[char] ?? [...char.normalize("NFKD")].filter((part) => !/\p{M}/u.test(part)).join("");
    const usable = near && near !== char && [...near].every((part) => faceFor(part));
    for (const part of usable ? near : "?") {
      const face = faceFor(part);
      if (face) add(face, part);
    }
    // Ligatures read the same once split; anything else has changed.
    if (!usable || !/^[ﬀ-ﬆ]$/.test(char)) simplified += 1;
  }
  return { runs, simplified };
}

export function measureRuns(runs: Run[], size: number, spacing: number): number {
  return runs.reduce((total, run) => total + run.face.width(run.text, size) + spacing * [...run.text].length, 0);
}

export type TextStyle = {
  size: number;
  /** Red, green and blue from 0 to 1. */
  color: [number, number, number];
  /** Points added after each letter. */
  spacing: number;
  /** Horizontal stretch; 1 is natural. */
  squeeze?: number;
  /** Degrees the line runs clockwise from level, for text on a tilted photo. */
  angle?: number;
  invisible?: boolean;
};

export class PdfTextWriter {
  private faces = new Map<string, Promise<PdfFace>>();
  /** `trim`: a font of the user's, of which only the glyphs shown are kept. */
  private embedded: Array<{ font: PDFFont; openTypeCff: boolean; trim?: { bytes: Uint8Array; used: Set<number> } }> = [];
  private resources = new Map<PDFPage, Map<PDFRef, PDFName>>();
  /** Copies of embedded fonts whose widths include a letter spacing. */
  private spaced = new Map<PDFFont, Map<number, PDFRef>>();

  constructor(
    private pdfLib: PdfLib,
    private pdf: PDFDocument,
    private fontkit: Fontkit,
  ) {
    // fontkit leaves `cff` unset on OpenType files, so pdf-lib would file their
    // outlines as TrueType ones, which readers can't draw.
    const create = (bytes: Uint8Array) => {
      const font = (fontkit as unknown as { create(data: Uint8Array): FontkitFont }).create(bytes);
      if (font.directory.tables["CFF "]) font.cff = true;
      return font;
    };
    pdf.registerFontkit({ create } as unknown as Fontkit);
  }

  private fromBytes(
    bytes: Uint8Array,
    { has, used, name }: { has?: (code: number) => boolean; used?: Set<number>; name?: string } = {},
  ): PdfFace {
    const layout = this.fontkit.create(bytes) as unknown as FontkitFont;
    // Named "ABCDEF+Name", as PDFs do. pdf-lib's own "Name-1234" would read back
    // as some other font when the export is opened again.
    const tag = Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");
    const base = (name ?? layout.postscriptName ?? "").replace(/[\s()<>[\]{}/%#]/g, "");
    const customName = base ? `${tag}+${base}` : undefined;
    let embedding: Promise<PDFFont> | null = null;
    return {
      scale: 1,
      used,
      layout,
      has: has ?? ((code) => layout.hasGlyphForCodePoint(code)),
      width: (text, size) =>
        (layout.layout(text, FEATURES).positions.reduce((sum, position) => sum + position.xAdvance, 0) * size) /
        layout.unitsPerEm,
      ascent: layout.ascent / layout.unitsPerEm,
      descent: -layout.descent / layout.unitsPerEm,
      embed: () => {
        embedding ??= this.pdf.embedFont(bytes, { subset: false, features: FEATURES, customName }).then((font) => {
          this.embedded.push({
            font,
            openTypeCff: Boolean(layout.directory.tables["CFF "]),
            trim: used && { bytes, used },
          });
          return font;
        });
        return embedding;
      },
    };
  }

  private cached(key: string, load: () => Promise<PdfFace>): Promise<PdfFace> {
    let face = this.faces.get(key);
    if (!face) {
      face = load();
      this.faces.set(key, face);
    }
    return face;
  }

  private async standard(name: "Helvetica" | "Times" | "Courier", bold: boolean, italic: boolean): Promise<PdfFace> {
    const { StandardFonts } = this.pdfLib;
    const variants = {
      Helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
      Times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
      Courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
    };
    const variant = variants[name][(bold ? 1 : 0) + (italic ? 2 : 0)];
    return this.cached(variant, async () => {
      const font = await this.pdf.embedFont(variant);
      const widths = new Map<string, number>();
      const advance = (char: string) => {
        let width = widths.get(char);
        if (width === undefined) {
          width = font.widthOfTextAtSize(char, 1000);
          widths.set(char, width);
        }
        return width;
      };
      return {
        scale: 1,
        layout: null,
        has: isWinAnsi,
        // Character by character: kerning isn't applied when these are written.
        width: (text, size) => ([...text].reduce((sum, char) => sum + advance(char), 0) * size) / 1000,
        ascent: null,
        descent: null,
        embed: async () => font,
      };
    });
  }

  private async load(face: Face, resolved: ResolvedFont): Promise<PdfFace[]> {
    if (face.type === "standard") return [await this.standard(face.name, resolved.weight === 700, resolved.italic)];
    if (face.type === "document") {
      const { font } = face;
      // The name the source PDF gave it, without that file's own tag or numbering.
      const name = font.key.replace(/^[A-Z]{6}\+|#\d+$/g, "");
      return [
        await this.cached(font.cssName, async () => this.fromBytes(font.bytes!, { has: (code) => font.chars.has(code), name })),
      ];
    }
    const scale = face.scale ?? 1;
    const capitals = face.capitals ?? false;
    const files = libraryFiles(face.family, face.weight, face.italic).filter(({ subset }) => !capitals || subset !== "latin-ext");
    return Promise.all(
      files.map(async ({ url }) => {
        const plain = () =>
          this.cached(url, async () => {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`The ${face.family.name} font couldn’t be loaded. Check your connection.`);
            const bytes = await woffToSfnt(new Uint8Array(await response.arrayBuffer()));
            // The user's own fonts may be licensed: only the letters used go along.
            return this.fromBytes(bytes, { used: face.family.files ? new Set() : undefined });
          });
        if (scale === 1 && !capitals) return plain();
        // The same file, set larger or smaller, for every letter or only the tall ones.
        return this.cached(`${url}@${scale}${capitals ? ":capitals" : ""}`, async () => {
          const base = await plain();
          return {
            ...base,
            scale,
            has: capitals ? (code: number) => isCapital(code) && base.has(code) : base.has,
            width: (text: string, size: number) => base.width(text, size * scale),
          };
        });
      }),
    );
  }

  /** The fonts to try, in order, for a block. */
  async chain(resolved: ResolvedFont): Promise<PdfFace[]> {
    const chain: PdfFace[] = [];
    for (const face of resolved.faces) chain.push(...(await this.load(face, resolved)));
    return chain;
  }

  /** Fill a box measured from the top left. */
  fill(page: PDFPage, box: { x: number; y: number; width: number; height: number }, color: [number, number, number]): void {
    page.drawRectangle({ ...box, y: page.getHeight() - box.y - box.height, color: this.pdfLib.rgb(...color) });
  }

  /** Write runs from `x` along the baseline, both measured from the top left. */
  async draw(page: PDFPage, runs: Run[], x: number, baseline: number, style: TextStyle): Promise<void> {
    const lib = this.pdfLib;
    const squeeze = style.squeeze ?? 1;
    const turn = ((style.angle ?? 0) * Math.PI) / 180;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    let cursor = 0;
    for (const run of runs) {
      const font = await run.face.embed();
      // Thousandths of the font size added to each letter. Set apart from the
      // glyphs, it reads as gaps when copied: "D E C E M B E R".
      const size = style.size * run.face.scale;
      const extra = run.face.layout ? Math.round((style.spacing / size) * 1000) : 0;
      const ref = extra ? this.spacedRef(font, extra) : font.ref;
      let names = this.resources.get(page);
      if (!names) {
        names = new Map();
        this.resources.set(page, names);
      }
      let name = names.get(ref);
      if (!name) {
        name = page.node.newFontDictionary(font.name, ref);
        names.set(ref, name);
      }

      page.pushOperators(
        lib.pushGraphicsState(),
        lib.beginText(),
        lib.setFillingRgbColor(...style.color),
        lib.setFontAndSize(name, size),
        lib.setCharacterSpacing(extra ? 0 : style.spacing),
        lib.setCharacterSqueeze(squeeze * 100),
        lib.setTextRenderingMode(style.invisible ? lib.TextRenderingMode.Invisible : lib.TextRenderingMode.Fill),
        lib.setTextMatrix(cos, -sin, sin, cos, x + cursor * cos, page.getHeight() - baseline - cursor * sin),
        this.show(run, font),
        lib.endText(),
        lib.popGraphicsState(),
      );
      cursor += measureRuns([run], style.size, style.spacing) * squeeze;
    }
  }

  private spacedRef(font: PDFFont, extra: number): PDFRef {
    let bySpacing = this.spaced.get(font);
    if (!bySpacing) {
      bySpacing = new Map();
      this.spaced.set(font, bySpacing);
    }
    let ref = bySpacing.get(extra);
    if (!ref) {
      ref = this.pdf.context.nextRef(); // filled in by `finish`
      bySpacing.set(extra, ref);
    }
    return ref;
  }

  /** The font again, sharing its file, with `extra` added to every width. */
  private writeSpacedFont(font: PDFFont, extra: number, ref: PDFRef): void {
    const { PDFArray, PDFDict, PDFName } = this.pdfLib;
    const { context } = this.pdf;
    const outer = context.lookup(font.ref, PDFDict).clone(context);
    const inner = outer.lookup(PDFName.of("DescendantFonts"), PDFArray).lookup(0, PDFDict).clone(context);
    // Written by pdf-lib as: first glyph, [widths], first glyph, [widths]…
    const widths = inner
      .lookup(PDFName.of("W"), PDFArray)
      .asArray()
      .map((entry) =>
        entry instanceof PDFArray
          ? context.obj(entry.asArray().map((width) => Math.max(0, (width as PDFNumber).asNumber() + extra)))
          : entry,
      );
    inner.set(PDFName.of("W"), context.obj(widths));
    outer.set(PDFName.of("DescendantFonts"), context.obj([context.register(inner)]));
    context.assign(ref, outer);
  }

  /** Show a run, moving glyphs together where the font kerns them. */
  private show(run: Run, font: PDFFont) {
    const lib = this.pdfLib;
    const { layout } = run.face;
    if (!layout) return lib.showText(font.encodeText(run.text));

    const { glyphs, positions } = layout.layout(run.text, FEATURES);
    const parts = [];
    let hex = "";
    for (const [index, glyph] of glyphs.entries()) {
      run.face.used?.add(glyph.id);
      hex += glyph.id.toString(16).padStart(4, "0");
      const adjust = ((glyph.advanceWidth - positions[index].xAdvance) * 1000) / layout.unitsPerEm;
      if (Math.abs(adjust) >= 1) {
        parts.push(lib.PDFHexString.of(hex), lib.PDFNumber.of(adjust));
        hex = "";
      }
    }
    if (hex) parts.push(lib.PDFHexString.of(hex));
    return lib.PDFOperator.of(lib.PDFOperatorNames.ShowTextAdjusted, [this.pdf.context.obj(parts)]);
  }

  /** Call before saving. */
  async finish(): Promise<void> {
    await this.pdf.flush();
    const { PDFArray, PDFDict, PDFName } = this.pdfLib;
    // pdf-lib labels CFF-flavoured OpenType files as bare CFF, which strict
    // readers reject; say what they are.
    const { context } = this.pdf;
    for (const { font, openTypeCff, trim } of this.embedded) {
      if (!openTypeCff && !trim) continue;
      const descriptor = context
        .lookup(font.ref, PDFDict)
        .lookup(PDFName.of("DescendantFonts"), PDFArray)
        .lookup(0, PDFDict)
        .lookup(PDFName.of("FontDescriptor"), PDFDict);
      const entry = PDFName.of(openTypeCff ? "FontFile3" : "FontFile2");
      if (trim) {
        const file = context.flateStream(keepGlyphs(trim.bytes, trim.used), openTypeCff ? { Subtype: "OpenType" } : {});
        context.assign(descriptor.get(entry) as PDFRef, file);
        continue;
      }
      const file = descriptor.lookup(entry) as unknown as
        | { dict: { set(key: PDFName, value: PDFName): void } }
        | undefined;
      file?.dict.set(PDFName.of("Subtype"), PDFName.of("OpenType"));
    }
    for (const [font, bySpacing] of this.spaced) {
      for (const [extra, ref] of bySpacing) this.writeSpacedFont(font, extra, ref);
    }
  }
}
