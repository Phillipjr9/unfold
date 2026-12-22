/**
 * Fonts read out of an imported PDF. pdf.js hands back each embedded font with
 * its glyphs on private code points; `remapFont` puts them back on the letters
 * they draw, so new text can be typed in the document's own font.
 */
import { familyNameOf, styleOfName } from "./library";
import { remapFont } from "./sfnt";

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
  cssName: string;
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
};

type PdfPageWithFonts = {
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  commonObjs: { get(id: string, callback: (value: unknown) => void): unknown };
};

type Glyph = { unicode?: string; fontChar?: string; width?: number } | number | null;

type Draft = {
  key: string;
  object: PdfFontObject;
  glyphs: Map<number, number>;
  spaceWidth?: number;
};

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
  async addPage(pdfPage: unknown, ops: { setFont: number; showText: number }): Promise<void> {
    const page = pdfPage as PdfPageWithFonts;
    const list = await page.getOperatorList();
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
        const [unicode, extra] = [...glyph.unicode];
        if (unicode === undefined || extra !== undefined) continue; // ligatures have no single letter
        const code = unicode.codePointAt(0)!;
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
        const draft: Draft = { key, object, glyphs: new Map() };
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

  finish(): DocumentFont[] {
    return [...this.drafts.values()].map((draft) => {
      const { object, key } = draft;
      const name = object.name ?? "";
      const details = this.info(key)!;
      let copy: ReturnType<typeof remapFont> = null;
      const missing = object.missingFile || (this.carried !== null && !this.carried.has(name));
      if (!missing && !object.isType3Font && object.data?.length && draft.glyphs.size > 0) {
        try {
          copy = remapFont(object.data, draft.glyphs, draft.spaceWidth);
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
        cssName: `UFD ${cssCounter}`,
      };
    });
  }
}

const registered = new Map<string, FontFace>();

/** Make a document's fonts available to the page. */
export async function registerDocumentFonts(fonts: DocumentFont[]): Promise<DocumentFont[]> {
  return Promise.all(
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
