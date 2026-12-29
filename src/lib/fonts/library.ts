/**
 * The fonts DocUnfold ships with. They are real files served by the app, so text
 * looks the same on screen, in an exported PDF, and in an exported image.
 * `scripts/vendor-assets.mjs` copies the files listed in library.json into
 * public/vendor/fonts. Fonts the user adds (user.ts) join the same list.
 */
import families from "./library.json";

export type FontCategory = "sans" | "serif" | "mono" | "display" | "script";
export type FontWeight = 400 | 700;

export type LibraryFamily = {
  id: string;
  name: string;
  category: FontCategory;
  /** "400", "400i", "700", "700i" */
  styles: string[];
  latinExt: boolean;
  /** Fonts this one can replace, normalised: the same design or the same widths. */
  standsFor: string[];
  /** Set on fonts the user added: an address for each style's file… */
  files?: Record<string, string>;
  /** …and the characters they have. */
  chars?: Set<number>;
};

const SHIPPED = families as LibraryFamily[];
/** Every font the app can set text in, the user's own included. */
export const LIBRARY: LibraryFamily[] = [...SHIPPED];
let BY_ID = new Map(LIBRARY.map((family) => [family.id, family]));

export const LATIN_RANGE =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
export const LATIN_EXT_RANGE =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

/** Capitals and figures, which stand taller than the small letters. */
const CAPITAL_RANGE = "U+0030-0039,U+0041-005A,U+00C0-00D6,U+00D8-00DE";

export const isCapital = (code: number) =>
  (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0xc0 && code <= 0xde && code !== 0xd7);

const SPANS = `${LATIN_RANGE},${LATIN_EXT_RANGE}`.split(",").map((span) => span.slice(2).split("-").map((end) => parseInt(end, 16)));

/** Whether the shipped files reach this far: they hold Latin letters only. */
export const shippedCovers = (code: number) => SPANS.some(([first, last = first]) => code >= first && code <= last);

const STYLE_WORD =
  /^(regular|bold|italic|oblique|light|medium|semibold|demibold|demi|extrabold|ultrabold|black|heavy|thin|extralight|ultralight|book|roman|normal|it|bolditalic|boldoblique|boldit|semibolditalic|mediumitalic|lightitalic|identity|h|v)(mt|ps)?$/i;

/** "BCDEFG+TimesNewRomanPS-BoldItalicMT" → "Times New Roman" */
export function familyNameOf(pdfName: string): string {
  const tokens = pdfName
    .trim()
    .replace(/^[A-Z]{6}\+/, "")
    .split(/[-,_\s]+/)
    .filter(Boolean);
  while (tokens.length > 1 && (STYLE_WORD.test(tokens[tokens.length - 1]) || /^(mt|ps|psmt)$/i.test(tokens[tokens.length - 1]))) {
    tokens.pop();
  }
  return tokens
    .join(" ")
    .replace(/(PSMT|PS|MT)$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\b(Source Sans) (3|Pro)\b/, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

export function styleOfName(pdfName: string): { bold: boolean; italic: boolean } {
  const name = pdfName.replace(/^[A-Z]{6}\+/, "");
  return {
    bold: /bold|black|heavy|demi(?!.*condensed)|(?<![a-z])bd(?![a-z])/i.test(name),
    italic: /italic|oblique|(?<=[a-z])It(MT)?$|[-,]It(MT)?$|BoldIt/.test(name) || /italic|oblique/i.test(name),
  };
}

export function fontKeyName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function namesOf(list: LibraryFamily[]): Map<string, LibraryFamily> {
  const map = new Map<string, LibraryFamily>();
  for (const family of list) {
    for (const key of [fontKeyName(family.id), fontKeyName(family.name), ...family.standsFor]) {
      if (key && !map.has(key)) map.set(key, family);
    }
  }
  return map;
}

let MATCHES = namesOf(LIBRARY);

/** The library family with the same design or widths as a named font, if any. */
export function matchLibraryFamily(name?: string | null): LibraryFamily | null {
  if (!name) return null;
  const direct = MATCHES.get(fontKeyName(name));
  if (direct) return direct;
  const family = familyNameOf(name);
  return MATCHES.get(fontKeyName(family)) ?? MATCHES.get(fontKeyName(family.replace(/\b(Pro|Std|Com)\b/g, ""))) ?? null;
}

export function libraryFamily(id: string): LibraryFamily | null {
  return BY_ID.get(id) ?? null;
}

export function closestFamily(category: FontCategory): LibraryFamily {
  return BY_ID.get(category === "serif" ? "tinos" : category === "mono" ? "cousine" : "arimo")!;
}

/** The nearest weight and slant the family actually has. */
export function availableStyle(family: LibraryFamily, weight: FontWeight, italic: boolean) {
  const wanted = `${weight}${italic ? "i" : ""}`;
  const order = [wanted, `${weight}`, `400${italic ? "i" : ""}`, "400"];
  const style = order.find((candidate) => family.styles.includes(candidate)) ?? family.styles[0];
  return { weight: (style.startsWith("7") ? 700 : 400) as FontWeight, italic: style.endsWith("i") };
}

export function libraryFiles(family: LibraryFamily, weight: FontWeight, italic: boolean) {
  const style = availableStyle(family, weight, italic);
  if (family.files) return [{ subset: "all" as const, url: family.files[`${style.weight}${style.italic ? "i" : ""}`] }];
  const slant = style.italic ? "italic" : "normal";
  const subsets = family.latinExt ? (["latin", "latin-ext"] as const) : (["latin"] as const);
  return subsets.map((subset) => ({
    subset,
    url: `/vendor/fonts/${family.id}-${subset}-${style.weight}-${slant}.woff`,
  }));
}

export function libraryCssName(family: LibraryFamily, scale = 1, capitals = false): string {
  // The user's own font may share a name with a shipped one.
  const name = `${family.files ? "UFU" : "UF"} ${family.name}`;
  if (capitals) return `${name} capitals ${Math.round(scale * 100)}`;
  return scale === 1 ? name : `${name} ${Math.round(scale * 100)}`;
}

const faces = new Map<string, FontFace[]>();
let registered = false;

/** The browser's faces for one style, `scale` times their normal size. */
function facesFor(family: LibraryFamily, weight: FontWeight, italic: boolean, scale = 1, capitals = false): FontFace[] {
  const style = availableStyle(family, weight, italic);
  const key = `${family.id}:${style.weight}${style.italic ? "i" : ""}:${scale}${capitals ? ":capitals" : ""}`;
  let list = faces.get(key);
  if (!list) {
    const files = libraryFiles(family, style.weight, style.italic).filter(({ subset }) => !capitals || subset !== "latin-ext");
    list = files.map(({ subset, url }) => {
      const source = family.files ? `url(${url})` : `url(${url}) format("woff")`;
      const range = capitals ? CAPITAL_RANGE : subset === "all" ? null : subset === "latin" ? LATIN_RANGE : LATIN_EXT_RANGE;
      const face = new FontFace(libraryCssName(family, scale, capitals), source, {
        weight: String(style.weight),
        style: style.italic ? "italic" : "normal",
        ...(range ? { unicodeRange: range } : {}),
        ...(scale === 1 ? {} : { sizeAdjust: `${Math.round(scale * 100)}%` }),
      });
      document.fonts.add(face);
      return face;
    });
    faces.set(key, list);
  }
  return list;
}

/**
 * Tell the browser about every library face. Nothing is downloaded until text
 * actually uses one.
 */
export function registerLibraryFaces(): void {
  if (registered || typeof document === "undefined" || typeof FontFace === "undefined") return;
  registered = true;
  for (const family of LIBRARY) {
    for (const style of family.styles) {
      facesFor(family, style.startsWith("7") ? 700 : 400, style.endsWith("i"));
    }
  }
}

/** A face at another size, for filling in another font's missing letters. */
export function registerScaledFace(
  family: LibraryFamily,
  weight: FontWeight,
  italic: boolean,
  scale: number,
  capitals = false,
): void {
  if (typeof document !== "undefined" && typeof FontFace !== "undefined") facesFor(family, weight, italic, scale, capitals);
}

/** Canvas text doesn't trigger downloads, so load a face before drawing with it. */
export async function loadLibraryFace(
  family: LibraryFamily,
  weight: FontWeight,
  italic: boolean,
  text = "",
  scale = 1,
): Promise<void> {
  registerLibraryFaces();
  const list = facesFor(family, weight, italic, scale);
  const needsExt = /[\u0100-\u024f\u1e00-\u1eff\u20a0-\u20c0]/.test(text);
  await Promise.all(list.slice(0, needsExt ? list.length : 1).map((face) => face.load()));
}

let version = 0;
const listeners = new Set<() => void>();

/** For screens that must redraw when a font is added or removed. */
export function subscribeFonts(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function fontsVersion(): number {
  return version;
}

/** Replace the fonts the user added. Theirs win over shipped fonts of the same name. */
export function setUserFamilies(added: LibraryFamily[]): void {
  for (const family of LIBRARY.slice(SHIPPED.length)) {
    for (const [key, list] of faces) {
      if (!key.startsWith(`${family.id}:`)) continue;
      for (const face of list) document.fonts.delete(face);
      faces.delete(key);
    }
  }
  LIBRARY.splice(SHIPPED.length, LIBRARY.length, ...added);
  BY_ID = new Map(LIBRARY.map((family) => [family.id, family]));
  MATCHES = namesOf([...added, ...SHIPPED]);
  for (const family of added) {
    for (const style of family.styles) facesFor(family, style.startsWith("7") ? 700 : 400, style.endsWith("i"));
  }
  version += 1;
  for (const listener of listeners) listener();
}
