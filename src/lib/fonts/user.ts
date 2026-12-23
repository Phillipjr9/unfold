/**
 * Fonts the user adds from their own files. They're kept in this browser
 * (IndexedDB), never uploaded, and join the font library while the app runs.
 */
import { familyNameOf, fontKeyName, setUserFamilies, type FontCategory, type LibraryFamily } from "./library";

export const FONT_FILES = ".ttf,.otf,.woff";
export const isFontFile = (name: string) => /\.(ttf|otf|woff2?|ttc)$/i.test(name);

const MAX_BYTES = 8 * 1024 * 1024;

type StoredFont = {
  /** Family and style, e.g. "user-lumiostwold:400". */
  key: string;
  id: string;
  style: string;
  name: string;
  category: FontCategory;
  /** Names a PDF may call this font by. */
  aliases: string[];
  chars: number[];
  bytes: ArrayBuffer;
};

type Parsed = {
  familyName?: string;
  subfamilyName?: string;
  fullName?: string;
  postscriptName?: string;
  characterSet: number[];
  directory: { tables: Record<string, unknown> };
  getName?(key: string): string | null;
  "OS/2"?: {
    fsSelection?: { bold?: boolean; italic?: boolean; oblique?: boolean };
    panose?: ArrayLike<number>;
  };
  post?: { isFixedPitch?: number };
};

const records = new Map<string, StoredFont>();
const urls = new Map<string, string>();

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("unfold-fonts", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("fonts", { keyPath: "key" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      try {
        const transaction = database.transaction("fonts", mode);
        const request = run(transaction.objectStore("fonts"));
        transaction.oncomplete = () => {
          database.close();
          resolve(request.result);
        };
        transaction.onabort = () => {
          database.close();
          reject(transaction.error);
        };
      } catch (error) {
        database.close();
        reject(error);
      }
    };
  });
}

function forget(key: string): void {
  const url = urls.get(key);
  if (url) URL.revokeObjectURL(url);
  urls.delete(key);
}

function publish(): void {
  const families = new Map<string, LibraryFamily>();
  for (const record of records.values()) {
    let url = urls.get(record.key);
    if (!url) urls.set(record.key, (url = URL.createObjectURL(new Blob([record.bytes]))));
    let family = families.get(record.id);
    if (!family) {
      family = {
        id: record.id,
        name: record.name,
        category: record.category,
        styles: [],
        latinExt: true,
        standsFor: [],
        files: {},
        chars: new Set(),
      };
      families.set(record.id, family);
    }
    family.styles.push(record.style);
    family.standsFor.push(...record.aliases);
    family.files![record.style] = url;
    for (const code of record.chars) family.chars!.add(code);
  }
  setUserFamilies([...families.values()].sort((a, b) => a.name.localeCompare(b.name)));
}

let restored: Promise<void> | null = null;

async function load(): Promise<void> {
  try {
    const stored = await withStore("readonly", (store) => store.getAll() as IDBRequest<StoredFont[]>);
    for (const record of stored) if (!records.has(record.key)) records.set(record.key, record);
    if (records.size > 0) publish();
  } catch {
    // No storage (some private windows): fonts then last for one visit.
  }
}

/** Bring back the fonts added on earlier visits. Safe to call repeatedly. */
export function restoreFonts(): Promise<void> {
  // Storage that doesn't answer mustn't keep the app from opening.
  restored ??= Promise.race([load(), new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
  return restored;
}

/** Font names carry hyphens and the odd decoration: "☞Lumios Typewriter Old". */
const clean = (value?: string | null) =>
  (value ?? "")
    .replace(/[-_]+/g, " ")
    .replace(/[^\p{L}\p{N} .&'+()]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();

function categoryOf(font: Parsed, name: string): FontCategory {
  if (font.post?.isFixedPitch || /mono|typewriter|courier/i.test(name) || /TW\b/.test(name)) return "mono";
  const [kind, serifs] = Array.from(font["OS/2"]?.panose ?? []);
  if (kind === 3) return "script";
  if (kind === 4) return "display";
  if (kind === 2 && serifs >= 2) return serifs <= 10 ? "serif" : "sans";
  return !/sans/i.test(name) && /serif|slab|roman|garamond/i.test(name) ? "serif" : "sans";
}

function describe(font: Parsed, fileName: string, bytes: ArrayBuffer): StoredFont {
  const preferred = clean(font.getName?.("preferredFamily"));
  let name = preferred || clean(font.familyName) || clean(font.fullName) || clean(fileName.replace(/\.\w+$/, ""));
  // Bold and italic are styles of a family. Anything else, "Light" or "Semi
  // Bold", makes a family of its own.
  const sub = clean((preferred && font.getName?.("preferredSubfamily")) || font.subfamilyName);
  const flags = font["OS/2"]?.fsSelection;
  const between = /\b(semi|demi|extra|ultra) ?bold\b/i.test(sub);
  const bold = !between && (Boolean(flags?.bold) || /\bbold\b/i.test(sub));
  const italic = Boolean(flags?.italic || flags?.oblique) || /italic|oblique/i.test(sub);
  const style = `${bold ? 700 : 400}${italic ? "i" : ""}`;
  const plain = between
    ? /\b(regular|italic|oblique|roman|book|normal)\b/gi
    : /\b(regular|bold|italic|oblique|roman|book|normal)\b/gi;
  const extra = sub.replace(plain, "").replace(/\s+/g, " ").trim();
  if (extra && !name.toLowerCase().includes(extra.toLowerCase())) name = `${name} ${extra}`;

  const postscript = font.postscriptName ?? "";
  // A "Foo Light" mustn't answer to plain "Foo".
  const broader = extra ? [] : [familyNameOf(postscript), clean(font.familyName)];
  const aliases = [postscript, clean(font.fullName), ...broader];
  const id = `user-${(fontKeyName(name) || fontKeyName(fileName)).slice(0, 60)}`;
  return {
    key: `${id}:${style}`,
    id,
    style,
    name: name.slice(0, 60),
    category: categoryOf(font, name),
    aliases: [...new Set(aliases.map(fontKeyName).filter(Boolean))],
    chars: font.characterSet,
    bytes,
  };
}

/** Add one font file and say which family it joined. */
export async function addFont(file: File): Promise<{ id: string; name: string }> {
  const refused = new Error(`${file.name} can’t be used. Choose a .ttf, .otf, or .woff font file.`);
  if (!/\.(ttf|otf|woff)$/i.test(file.name)) throw refused;
  if (file.size > MAX_BYTES) throw new Error(`${file.name} is larger than 8 MB.`);
  await restoreFonts();
  const bytes = await file.arrayBuffer();
  // WOFF2 and font collections can't be written into a PDF.
  const signature = String.fromCharCode(...new Uint8Array(bytes.slice(0, 4)));
  if (signature === "wOF2" || signature === "ttcf") throw refused;

  let font: Parsed;
  try {
    const { default: fontkit } = await import("@pdf-lib/fontkit");
    font = fontkit.create(new Uint8Array(bytes)) as unknown as Parsed;
    // PDF has no place for the newer variable outlines.
    if (font.directory.tables.CFF2) throw refused;
    // Only what the browser will draw is any use.
    await new FontFace("unfold-check", bytes.slice(0)).load();
  } catch {
    throw refused;
  }

  const record = describe(font, file.name, bytes);
  forget(record.key);
  records.set(record.key, record);
  publish();
  try {
    await withStore("readwrite", (store) => store.put(record));
  } catch {
    // Kept for this visit only.
  }
  return { id: record.id, name: record.name };
}

export async function removeFont(id: string): Promise<void> {
  const gone = [...records.values()].filter((record) => record.id === id);
  for (const record of gone) {
    records.delete(record.key);
    forget(record.key);
  }
  publish();
  for (const record of gone) {
    try {
      await withStore("readwrite", (store) => store.delete(record.key));
    } catch {
      // Nothing was stored.
    }
  }
}
