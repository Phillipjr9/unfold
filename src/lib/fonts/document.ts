/**
 * Fonts read out of an imported PDF. pdf.js hands back each embedded font with
 * its glyphs on private code points; `remapFont` puts them back on the letters
 * they draw, so new text can be typed in the document's own font.
 */
import { unicodeOfGlyphName } from "./encoding";
import { familyNameOf, styleOfName } from "./library";
import { LIGATURES, ligatureOf } from "./ligatures";
import { remapFont, unicodeGlyphs } from "./sfnt";
import { lookalikeFor, standInScales, twinOf } from "./standin";

export type StandardFontName = "Helvetica" | "Times" | "Courier";

export type DocumentFont = {
  /** The font's name inside the PDF, subset prefix included. */
  key: string;
  family: string;
  bold: boolean;
  italic: boolean;
  category: "sans" | "serif" | "mono";
  /** The PDF carries this font and a usable copy could be made. */
  embedded: boolean;
  /** One of the built-in PDF fonts, referred to by name only. */
  standard: StandardFontName | null;
  bytes: Uint8Array | null;
  /** Code points the copy can draw. */
  chars: Set<number>;
  /** Letters the PDF showed joined, as "fi" often is. */
  ligatures?: string[];
  cssName: string;
  /** Scales letters borrowed from another font to the height of this one's. */
  standScale?: number;
  /** The same for capitals and figures, where they need another. */
  capScale?: number;
  /** The library family shaped most like this one, for a font not known by name. */
  lookalike?: string;
  /** The library family that is this very font, with every letter the same width. */
  twin?: string;
};

type PdfFontObject = {
  name?: string;
  data?: Uint8Array;
  missingFile?: boolean;
  bold?: boolean;
  black?: boolean;
  italic?: boolean;
  isMonospace?: boolean;
  isSerifFont?: boolean;
  isType3Font?: boolean;
  type?: string;
  composite?: boolean;
  isSymbolicFont?: boolean;
  /** Character code → the private code point pdf.js filed its glyph under. */
  toFontChar?: Map<number, number>;
  differences?: Map<number, string>;
  defaultEncoding?: string[];
};

type PdfPageWithFonts = {
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  commonObjs: { get(id: string, callback: (value: unknown) => void): unknown };
};

type Glyph = { unicode?: string; fontChar?: string; width?: number; originalCharCode?: number } | number | null;

type Draft = {
  key: string;
  object: PdfFontObject;
  glyphs: Map<number, number>;
  /** Character codes pages showed, and the letters they stood for. */
  codes: Map<number, number>;
  /** Letters shown joined, and the private code point of that glyph. */
  ligatures: Map<string, number>;
  spaceWidth?: number;
};

/** A no-break space and a soft hyphen are spelled like their plain forms. */
const plain = (code: number) => (code === 0xa0 ? 0x20 : code === 0xad ? 0x2d : code);

/**
 * Letters a single-byte TrueType font carries that no page showed, told by the
 * glyph names of its encoding: letter → private code point.
 */
function namedLetters({ object, codes }: Draft): Map<number, number> {
  const letters = new Map<number, number>();
  const { toFontChar, differences, defaultEncoding, composite, isSymbolicFont, type } = object;
  // Other kinds of font file file missing letters under a blank "not defined".
  if (composite || type !== "TrueType" || !toFontChar?.size) return letters;
  // Windows and Mac encodings. A made-up numbering would mislead.
  const standard = !isSymbolicFont && (defaultEncoding?.[0x80] === "Euro" || defaultEncoding?.[0x8a] === "adieresis");
  const meaning = (code: number) => {
    const name = differences?.get(code) ?? (standard ? defaultEncoding?.[code] : undefined);
    return name ? unicodeOfGlyphName(name) : null;
  };
  // What pages showed says whether the names can be believed.
  for (const [code, unicode] of codes) {
    const named = meaning(code);
    if (named !== null && plain(named) !== plain(unicode)) return letters;
  }
  for (const [code, fontChar] of toFontChar) {
    const unicode = meaning(code);
    if (unicode !== null && !letters.has(unicode)) letters.set(unicode, fontChar);
  }
  return letters;
}

let cssCounter = 0;

function categoryOf(name: string, object: PdfFontObject): DocumentFont["category"] {
  if (object.isMonospace || /mono|courier|consol|menlo|typewriter/i.test(name)) return "mono";
  if (/sans/i.test(name)) return "sans";
  if (object.isSerifFont || /serif|times|georgia|garamond|cambria|palatino|baskerville|minion|bodoni|didot|lora|merriweather|playfair|tinos|caladea|gelasio/i.test(name)) {
    return "serif";
  }
  return "sans";
}

export class FontCollector {
  private drafts = new Map<string, Draft>();
  private byId = new Map<string, Draft>();

  /**
   * `carried` names the fonts the file holds. It is needed when pdf.js draws
   * missing ones with its own, which would otherwise pass for the PDF's.
   */
  constructor(private carried: Set<string> | null = null) {}

  /** Read the fonts a page uses. Call once per page, before `keyFor`. */
  async addPage(
    pdfPage: unknown,
    ops: { setFont: number; showText: number },
    operators?: { fnArray: number[]; argsArray: unknown[][] },
  ): Promise<void> {
    const page = pdfPage as PdfPageWithFonts;
    const list = operators ?? (await page.getOperatorList());
    const used = new Map<string, Glyph[]>();
    let current = "";
    for (let i = 0; i < list.fnArray.length; i += 1) {
      if (list.fnArray[i] === ops.setFont) current = String(list.argsArray[i][0]);
      else if (list.fnArray[i] === ops.showText && current) {
        const glyphs = used.get(current) ?? [];
        glyphs.push(...(list.argsArray[i][0] as Glyph[]));
        used.set(current, glyphs);
      }
    }

    for (const [id, glyphs] of used) {
      let draft = this.byId.get(id);
      if (!draft) {
        const object = await new Promise<unknown>((resolve) => page.commonObjs.get(id, resolve));
        if (!object || typeof object !== "object" || !("name" in object)) continue;
        draft = this.draftFor(object as PdfFontObject);
        this.byId.set(id, draft);
      }
      for (const glyph of glyphs) {
        if (!glyph || typeof glyph !== "object" || !glyph.unicode || !glyph.fontChar) continue;
        const joined = ligatureOf(glyph.unicode);
        if (joined) draft.ligatures.set(joined, glyph.fontChar.codePointAt(0)!);
        const [unicode, extra] = [...glyph.unicode];
        if (unicode === undefined || extra !== undefined) continue; // ligatures have no single letter
        const code = unicode.codePointAt(0)!;
        if (glyph.originalCharCode !== undefined) draft.codes.set(glyph.originalCharCode, code);
        if (code === 0x20 && glyph.width) draft.spaceWidth ??= glyph.width;
        if (!draft.glyphs.has(code)) draft.glyphs.set(code, glyph.fontChar.codePointAt(0)!);
      }
    }
  }

  /** Two different fonts can share a name, so number the later ones. */
  private draftFor(object: PdfFontObject): Draft {
    const name = object.name || "Unnamed";
    for (let n = 1; ; n += 1) {
      const key = n === 1 ? name : `${name}#${n}`;
      const existing = this.drafts.get(key);
      if (!existing) {
        const draft: Draft = { key, object, glyphs: new Map(), codes: new Map(), ligatures: new Map() };
        this.drafts.set(key, draft);
        return draft;
      }
      const a = existing.object.data;
      const b = object.data;
      if (a?.length === b?.length && (!a || !b || a.every((byte, i) => byte === b[i]))) return existing;
    }
  }

  /** The font behind a text item's `fontName`. */
  keyFor(id: string): string | undefined {
    return this.byId.get(id)?.key;
  }

  info(key: string): { family: string; bold: boolean; italic: boolean } | null {
    const draft = this.drafts.get(key);
    if (!draft) return null;
    const name = draft.object.name ?? "";
    const style = styleOfName(name);
    return {
      family: familyNameOf(name) || "Unnamed",
      bold: Boolean(draft.object.bold || draft.object.black) || style.bold,
      italic: Boolean(draft.object.italic) || style.italic,
    };
  }

  private isMissing(object: PdfFontObject): boolean {
    return Boolean(object.missingFile || (this.carried !== null && !this.carried.has(object.name ?? "")));
  }

  /**
   * Multi-byte fonts holding glyphs that no page showed. Only their own file
   * can say which letters those are.
   */
  unnamed(): Set<string> {
    const names = new Set<string>();
    for (const { object, codes } of this.drafts.values()) {
      if (object.composite && !this.isMissing(object) && (object.toFontChar?.size ?? 0) > codes.size + 2) {
        names.add(object.name ?? "");
      }
    }
    return names;
  }

  /** `programs` holds the font files of `unnamed` fonts, by name. */
  finish(programs: Map<string, Uint8Array> = new Map()): DocumentFont[] {
    return [...this.drafts.values()].map((draft) => {
      const { object, key } = draft;
      const name = object.name ?? "";
      const details = this.info(key)!;
      let copy: ReturnType<typeof remapFont> = null;
      const missing = this.isMissing(object);
      if (!missing && !object.isType3Font && object.data?.length && draft.glyphs.size > 0) {
        try {
          const program = object.composite ? programs.get(name) : undefined;
          let named: Map<number, number> | undefined;
          try {
            named = program && unicodeGlyphs(program);
          } catch {
            // A font file we can't read; the letters pages showed still work.
          }
          // A ligature is reached by the code point Unicode gives it as one character.
          const joined = LIGATURES.flatMap(([letters, form]): Array<[number, number]> => {
            const glyph = draft.ligatures.get(letters);
            return glyph === undefined ? [] : [[form, glyph]];
          });
          const letters = new Map([...namedLetters(draft), ...draft.glyphs, ...joined]);
          copy = remapFont(object.data, letters, draft.spaceWidth, named);
        } catch {
          copy = null; // an unusual font; the library stands in for it
        }
      }
      const standard = /^(?:[A-Z]{6}\+)?(Helvetica|Times|Courier)(?:[-,]|$)/.exec(name)?.[1] as
        | StandardFontName
        | undefined;
      cssCounter += 1;
      return {
        key,
        ...details,
        category: categoryOf(name, object),
        embedded: copy !== null,
        standard: copy === null && missing ? (standard ?? null) : null,
        bytes: copy?.bytes ?? null,
        chars: new Set(copy?.chars),
        ligatures: draft.ligatures.size ? [...draft.ligatures.keys()] : undefined,
        cssName: `UFD ${cssCounter}`,
      };
    });
  }
}

const registered = new Map<string, FontFace>();

/** Make a document's fonts available to the page. */
export async function registerDocumentFonts(fonts: DocumentFont[]): Promise<DocumentFont[]> {
  const ready = await Promise.all(
    fonts.map(async (font) => {
      if (!font.bytes) return font;
      try {
        const face = new FontFace(font.cssName, font.bytes as BufferSource, {
          weight: font.bold ? "700" : "400",
          style: font.italic ? "italic" : "normal",
        });
        await face.load();
        document.fonts.add(face);
        registered.set(font.cssName, face);
        return font;
      } catch {
        // The browser refused the file.
        return { ...font, embedded: false, bytes: null, chars: new Set<number>() };
      }
    }),
  );
  // One at a time: each comparison draws many letters.
  const matched: DocumentFont[] = [];
  for (const font of ready) {
    if (!font.bytes) {
      matched.push(font);
      continue;
    }
    const lookalike = await lookalikeFor(font).catch(() => undefined);
    const twin = await twinOf(font).catch(() => undefined);
    matched.push({ ...font, lookalike, twin, ...(await standInScales({ ...font, lookalike })) });
  }
  return matched;
}

/**
 * Measure the stand-ins again after the user's own fonts change. Null if
 * every size stands.
 */
export async function restandFonts(fonts: DocumentFont[]): Promise<DocumentFont[] | null> {
  const next = await Promise.all(
    fonts.map(async (font) => {
      if (!font.bytes) return font;
      const { standScale, capScale } = await standInScales(font);
      return standScale === font.standScale && capScale === font.capScale ? font : { ...font, standScale, capScale };
    }),
  );
  return next.some((font, index) => font !== fonts[index]) ? next : null;
}

/** Drop the fonts of documents that are no longer open. */
export function releaseDocumentFonts(keep: DocumentFont[]): void {
  const wanted = new Set(keep.map((font) => font.cssName));
  for (const [cssName, face] of registered) {
    if (wanted.has(cssName)) continue;
    document.fonts.delete(face);
    registered.delete(cssName);
  }
}
