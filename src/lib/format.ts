import type { FontKey } from "@/lib/types";

export function cn(
  ...values: Array<string | false | null | undefined>
): string {
  return values.filter(Boolean).join(" ");
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** "1 page", "3 pages". */
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * How far past a block's box the page colour is painted when original text is
 * covered, in PDF points. The box is measured from baselines and advance
 * widths, so descenders and the edges of some glyphs fall just outside it.
 */
export function coverBleed(block: { fontSize: number; original: { fontSize: number } | null }) {
  const size = block.original?.fontSize ?? block.fontSize;
  return {
    x: Math.max(1.5, size * 0.18),
    top: Math.max(0.75, size * 0.05),
    // Descenders in faces such as Lora reach just past a quarter of the size.
    bottom: Math.max(2, size * 0.33),
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function timeAgo(iso: string): string {
  const date = new Date(iso);
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function newId(prefix: string): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return `${prefix}_${webCrypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function fileStem(name: string): string {
  return name.replace(/\.(pdf|jpe?g|png|docx|pptx|xlsx?)$/i, "").trim() || "docunfold-document";
}

// ---------------------------------------------------------------------------
// Font catalog
//
// DocUnfold keeps the original PDF font whenever it can. Known fonts resolve to
// a catalog entry; unknown fonts are stored as a custom key with the original
// name preserved, so editing never silently flattens a document to Helvetica,
// Times, or Courier. The catalog covers the fonts people actually meet in
// PDFs — system fonts, office fonts, and the common web fonts — grouped for
// the picker. Anything else still works: the browser uses the original name
// when it is installed, and exports fall back to the closest standard font.
// ---------------------------------------------------------------------------

export type FontCatalogEntry = {
  key: string;
  label: string;
  stack: string;
  pdf: string;
  docx: string;
  category: string;
  aliases: string[];
};

function font(
  key: string,
  label: string,
  stack: string,
  pdf: string,
  docx: string,
  category: string,
  aliases: string[] = [],
): FontCatalogEntry {
  return { key, label, stack, pdf, docx, category, aliases };
}

export const FONT_CATALOG: FontCatalogEntry[] = [
  // Legacy generic families (kept for documents saved before the catalog).
  font("sans", "Sans · Helvetica", 'Helvetica, Arial, "Liberation Sans", sans-serif', "helvetica", "Arial", "Generic", ["sans", "sans-serif"]),
  font("serif", "Serif · Times", '"Times New Roman", Times, "Liberation Serif", Georgia, serif', "times", "Times New Roman", "Generic", ["serif"]),
  font("mono", "Mono · Courier", '"Courier New", Courier, "Liberation Mono", monospace', "courier", "Courier New", "Generic", ["mono", "monospace"]),

  // Sans-serif
  font("arial", "Arial", 'Arial, Helvetica, "Liberation Sans", sans-serif', "helvetica", "Arial", "Sans", ["arial", "liberation sans"]),
  font("helvetica", "Helvetica", 'Helvetica, Arial, "Liberation Sans", sans-serif', "helvetica", "Arial", "Sans", ["helvetica", "helvetica neue"]),
  font("verdana", "Verdana", 'Verdana, Geneva, Tahoma, sans-serif', "helvetica", "Verdana", "Sans", ["verdana"]),
  font("tahoma", "Tahoma", 'Tahoma, Geneva, Verdana, sans-serif', "helvetica", "Tahoma", "Sans", ["tahoma"]),
  font("trebuchet-ms", "Trebuchet MS", '"Trebuchet MS", "Lucida Grande", Verdana, sans-serif', "helvetica", "Trebuchet MS", "Sans", ["trebuchet", "trebuchet ms"]),
  font("calibri", "Calibri", 'Calibri, Carlito, "Segoe UI", sans-serif', "helvetica", "Calibri", "Sans", ["calibri", "carlito"]),
  font("segoe-ui", "Segoe UI", '"Segoe UI", "Helvetica Neue", Arial, sans-serif', "helvetica", "Segoe UI", "Sans", ["segoe ui", "segoeui"]),
  font("gill-sans", "Gill Sans", '"Gill Sans", "Gill Sans MT", "Humanist 521", "Segoe UI", sans-serif', "helvetica", "Gill Sans", "Sans", ["gill sans", "gill sans mt", "gill"]),
  font("roboto", "Roboto", 'Roboto, "Helvetica Neue", Arial, sans-serif', "helvetica", "Roboto", "Sans", ["roboto"]),
  font("open-sans", "Open Sans", '"Open Sans", "Helvetica Neue", Arial, sans-serif', "helvetica", "Open Sans", "Sans", ["open sans", "opensans"]),
  font("lato", "Lato", 'Lato, "Helvetica Neue", Arial, sans-serif', "helvetica", "Lato", "Sans", ["lato"]),
  font("montserrat", "Montserrat", 'Montserrat, "Helvetica Neue", Arial, sans-serif', "helvetica", "Montserrat", "Sans", ["montserrat"]),
  font("poppins", "Poppins", 'Poppins, "Helvetica Neue", Arial, sans-serif', "helvetica", "Poppins", "Sans", ["poppins"]),
  font("inter", "Inter", 'Inter, "Helvetica Neue", Arial, sans-serif', "helvetica", "Inter", "Sans", ["inter"]),
  font("source-sans", "Source Sans 3", '"Source Sans 3", "Source Sans Pro", Arial, sans-serif', "helvetica", "Source Sans 3", "Sans", ["source sans", "source sans pro", "source sans 3"]),
  font("noto-sans", "Noto Sans", '"Noto Sans", Arial, sans-serif', "helvetica", "Noto Sans", "Sans", ["noto sans"]),
  font("ubuntu", "Ubuntu", 'Ubuntu, "Helvetica Neue", Arial, sans-serif', "helvetica", "Ubuntu", "Sans", ["ubuntu"]),
  font("fira-sans", "Fira Sans", '"Fira Sans", "Helvetica Neue", Arial, sans-serif', "helvetica", "Fira Sans", "Sans", ["fira sans"]),
  font("work-sans", "Work Sans", '"Work Sans", "Helvetica Neue", Arial, sans-serif', "helvetica", "Work Sans", "Sans", ["work sans"]),
  font("nunito-sans", "Nunito Sans", '"Nunito Sans", "Helvetica Neue", Arial, sans-serif', "helvetica", "Nunito Sans", "Sans", ["nunito sans"]),
  font("pt-sans", "PT Sans", '"PT Sans", "Helvetica Neue", Arial, sans-serif', "helvetica", "PT Sans", "Sans", ["pt sans"]),
  font("raleway", "Raleway", 'Raleway, "Helvetica Neue", Arial, sans-serif', "helvetica", "Raleway", "Sans", ["raleway"]),
  font("oswald", "Oswald", 'Oswald, "Helvetica Neue", Arial, sans-serif', "helvetica", "Oswald", "Sans", ["oswald"]),
  font("bebas-neue", "Bebas Neue", '"Bebas Neue", "Helvetica Neue", Arial, sans-serif', "helvetica", "Bebas Neue", "Sans", ["bebas neue", "bebasneue"]),
  font("anton", "Anton", 'Anton, "Helvetica Neue", Arial, sans-serif', "helvetica", "Anton", "Sans", ["anton"]),
  font("archivo", "Archivo", 'Archivo, "Helvetica Neue", Arial, sans-serif', "helvetica", "Archivo", "Sans", ["archivo"]),
  font("barlow", "Barlow", 'Barlow, "Helvetica Neue", Arial, sans-serif', "helvetica", "Barlow", "Sans", ["barlow"]),
  font("manrope", "Manrope", 'Manrope, "Helvetica Neue", Arial, sans-serif', "helvetica", "Manrope", "Sans", ["manrope"]),
  font("plus-jakarta-sans", "Plus Jakarta Sans", '"Plus Jakarta Sans", "Helvetica Neue", Arial, sans-serif', "helvetica", "Plus Jakarta Sans", "Sans", ["plus jakarta sans"]),
  font("dm-sans", "DM Sans", '"DM Sans", "Helvetica Neue", Arial, sans-serif', "helvetica", "DM Sans", "Sans", ["dm sans"]),
  font("public-sans", "Public Sans", '"Public Sans", "Helvetica Neue", Arial, sans-serif', "helvetica", "Public Sans", "Sans", ["public sans"]),
  font("ibm-plex-sans", "IBM Plex Sans", '"IBM Plex Sans", "Helvetica Neue", Arial, sans-serif', "helvetica", "IBM Plex Sans", "Sans", ["ibm plex sans"]),
  font("system-ui", "System UI", 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', "helvetica", "Calibri", "Sans", ["system ui", "system-ui", "apple system", "-apple-system"]),

  // Serif
  font("times-new-roman", "Times New Roman", '"Times New Roman", Times, "Liberation Serif", serif', "times", "Times New Roman", "Serif", ["times new roman", "timesnewroman", "times"]),
  font("georgia", "Georgia", 'Georgia, "Times New Roman", serif', "times", "Georgia", "Serif", ["georgia"]),
  font("garamond", "Garamond", 'Garamond, "EB Garamond", Georgia, serif', "times", "Garamond", "Serif", ["garamond", "eb garamond"]),
  font("eb-garamond", "EB Garamond", '"EB Garamond", Garamond, Georgia, serif', "times", "EB Garamond", "Serif", ["eb garamond"]),
  font("cambria", "Cambria", 'Cambria, Georgia, "Times New Roman", serif', "times", "Cambria", "Serif", ["cambria"]),
  font("palatino", "Palatino", 'Palatino, "Palatino Linotype", "Book Antiqua", Georgia, serif', "times", "Palatino Linotype", "Serif", ["palatino", "palatino linotype", "palladio"]),
  font("book-antiqua", "Book Antiqua", '"Book Antiqua", Palatino, Georgia, serif', "times", "Book Antiqua", "Serif", ["book antiqua"]),
  font("baskerville", "Baskerville", 'Baskerville, "Baskerville Old Face", Georgia, serif', "times", "Baskerville", "Serif", ["baskerville", "baskerville old face"]),
  font("caslon", "Caslon", 'Caslon, "Adobe Caslon Pro", Georgia, serif', "times", "Caslon", "Serif", ["caslon", "adobe caslon pro"]),
  font("minion-pro", "Minion Pro", '"Minion Pro", Minion, Georgia, serif', "times", "Minion Pro", "Serif", ["minion pro", "minion"]),
  font("century-schoolbook", "Century Schoolbook", '"Century Schoolbook", Georgia, serif', "times", "Century Schoolbook", "Serif", ["century schoolbook", "century"]),
  font("constantia", "Constantia", 'Constantia, Georgia, serif', "times", "Constantia", "Serif", ["constantia"]),
  font("didot", "Didot", 'Didot, "Bodoni MT", Georgia, serif', "times", "Didot", "Serif", ["didot"]),
  font("bodoni-mt", "Bodoni MT", '"Bodoni MT", Didot, Georgia, serif', "times", "Bodoni MT", "Serif", ["bodoni mt", "bodoni"]),
  font("playfair-display", "Playfair Display", '"Playfair Display", Georgia, serif', "times", "Playfair Display", "Serif", ["playfair display", "playfair"]),
  font("merriweather", "Merriweather", 'Merriweather, Georgia, serif', "times", "Merriweather", "Serif", ["merriweather"]),
  font("lora", "Lora", 'Lora, Georgia, serif', "times", "Lora", "Serif", ["lora"]),
  font("source-serif", "Source Serif 4", '"Source Serif 4", "Source Serif Pro", Georgia, serif', "times", "Source Serif 4", "Serif", ["source serif", "source serif pro", "source serif 4"]),
  font("noto-serif", "Noto Serif", '"Noto Serif", Georgia, serif', "times", "Noto Serif", "Serif", ["noto serif"]),
  font("pt-serif", "PT Serif", '"PT Serif", Georgia, serif', "times", "PT Serif", "Serif", ["pt serif"]),
  font("crimson-pro", "Crimson Pro", '"Crimson Pro", Georgia, serif', "times", "Crimson Pro", "Serif", ["crimson pro"]),
  font("libre-baskerville", "Libre Baskerville", '"Libre Baskerville", Georgia, serif', "times", "Libre Baskerville", "Serif", ["libre baskerville"]),
  font("ibm-plex-serif", "IBM Plex Serif", '"IBM Plex Serif", Georgia, serif', "times", "IBM Plex Serif", "Serif", ["ibm plex serif"]),
  font("charter", "Charter", 'Charter, "Bitstream Charter", Georgia, serif', "times", "Charter", "Serif", ["charter", "bitstream charter"]),
  font("lucida-bright", "Lucida Bright", '"Lucida Bright", Georgia, serif', "times", "Lucida Bright", "Serif", ["lucida bright"]),
  font("rockwell", "Rockwell", 'Rockwell, "Courier Bold", Georgia, serif', "times", "Rockwell", "Serif", ["rockwell"]),
  font("cormorant", "Cormorant Garamond", '"Cormorant Garamond", Garamond, Georgia, serif', "times", "Cormorant Garamond", "Serif", ["cormorant", "cormorant garamond"]),
  font("spectral", "Spectral", 'Spectral, Georgia, serif', "times", "Spectral", "Serif", ["spectral"]),
  font("vollkorn", "Vollkorn", 'Vollkorn, Georgia, serif', "times", "Vollkorn", "Serif", ["vollkorn"]),
  font("bree-serif", "Bree Serif", '"Bree Serif", Georgia, serif', "times", "Bree Serif", "Serif", ["bree serif"]),
  font("zilla-slab", "Zilla Slab", '"Zilla Slab", Georgia, serif', "times", "Zilla Slab", "Serif", ["zilla slab"]),
  font("roboto-slab", "Roboto Slab", '"Roboto Slab", Georgia, serif', "times", "Roboto Slab", "Serif", ["roboto slab"]),
  font("cinzel", "Cinzel", 'Cinzel, "Times New Roman", serif', "times", "Cinzel", "Serif", ["cinzel"]),
  font("marcellus", "Marcellus", 'Marcellus, "Times New Roman", serif', "times", "Marcellus", "Serif", ["marcellus"]),

  // Monospace
  font("courier-new", "Courier New", '"Courier New", Courier, "Liberation Mono", monospace', "courier", "Courier New", "Mono", ["courier new"]),
  font("courier", "Courier", 'Courier, "Courier New", monospace', "courier", "Courier", "Mono", ["courier"]),
  font("ocr-a", "OCR-A", '"OCR-A", "OCR A", Consolas, monospace', "courier", "OCR-A", "Mono", ["ocr-a", "ocra", "ocr a"]),
  font("ocr-b", "OCR-B", '"OCR-B", "OCR B", Consolas, monospace', "courier", "OCR-B", "Mono", ["ocr-b", "ocrb", "ocr b"]),
  font("typewriter", "Typewriter / OCR look", '"Special Elite", "Courier Prime", "Cutive Mono", "Courier New", monospace', "courier", "Courier New", "Mono", ["typewriter", "typewriter look", "ocr look", "special elite", "courier prime", "cutive mono"]),
  font("consolas", "Consolas", 'Consolas, "Lucida Console", monospace', "courier", "Consolas", "Mono", ["consolas"]),
  font("menlo", "Menlo", 'Menlo, Monaco, Consolas, monospace', "courier", "Menlo", "Mono", ["menlo"]),
  font("monaco", "Monaco", 'Monaco, Menlo, Consolas, monospace', "courier", "Monaco", "Mono", ["monaco"]),
  font("dejavu-sans-mono", "DejaVu Sans Mono", '"DejaVu Sans Mono", Consolas, monospace', "courier", "DejaVu Sans Mono", "Mono", ["dejavu sans mono"]),
  font("liberation-mono", "Liberation Mono", '"Liberation Mono", "Courier New", monospace', "courier", "Liberation Mono", "Mono", ["liberation mono"]),
  font("jetbrains-mono", "JetBrains Mono", '"JetBrains Mono", Consolas, monospace', "courier", "JetBrains Mono", "Mono", ["jetbrains mono"]),
  font("fira-code", "Fira Code", '"Fira Code", Consolas, monospace', "courier", "Fira Code", "Mono", ["fira code"]),
  font("source-code-pro", "Source Code Pro", '"Source Code Pro", Consolas, monospace', "courier", "Source Code Pro", "Mono", ["source code pro"]),
  font("ibm-plex-mono", "IBM Plex Mono", '"IBM Plex Mono", Consolas, monospace', "courier", "IBM Plex Mono", "Mono", ["ibm plex mono"]),
  font("roboto-mono", "Roboto Mono", '"Roboto Mono", Consolas, monospace', "courier", "Roboto Mono", "Mono", ["roboto mono"]),
  font("space-mono", "Space Mono", '"Space Mono", Consolas, monospace', "courier", "Space Mono", "Mono", ["space mono"]),
  font("andale-mono", "Andale Mono", '"Andale Mono", "Courier New", monospace', "courier", "Andale Mono", "Mono", ["andale mono"]),
  font("lucida-console", "Lucida Console", '"Lucida Console", Monaco, monospace', "courier", "Lucida Console", "Mono", ["lucida console"]),
  font("noto-sans-mono", "Noto Sans Mono", '"Noto Sans Mono", Consolas, monospace', "courier", "Noto Sans Mono", "Mono", ["noto sans mono"]),

  // Display, script, and handwriting
  font("impact", "Impact", 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif', "helvetica", "Impact", "Display", ["impact"]),
  font("comic-sans", "Comic Sans MS", '"Comic Sans MS", "Comic Neue", cursive', "helvetica", "Comic Sans MS", "Display", ["comic sans", "comic sans ms", "comic neue"]),
  font("papyrus", "Papyrus", 'Papyrus, "Segoe Script", fantasy', "helvetica", "Papyrus", "Display", ["papyrus"]),
  font("bradley-hand", "Bradley Hand", '"Bradley Hand", "Segoe Script", cursive', "helvetica", "Bradley Hand", "Display", ["bradley hand"]),
  font("segoe-script", "Segoe Script", '"Segoe Script", "Bradley Hand", cursive', "helvetica", "Segoe Script", "Display", ["segoe script"]),
  font("cursive", "Cursive", "cursive", "times", "Comic Sans MS", "Display", ["cursive", "handwriting"]),
  font("fantasy", "Fantasy", "fantasy", "helvetica", "Impact", "Display", ["fantasy"]),
  font("great-vibes", "Great Vibes", '"Great Vibes", cursive', "times", "Great Vibes", "Script", ["great vibes"]),
  font("dancing-script", "Dancing Script", '"Dancing Script", cursive', "times", "Dancing Script", "Script", ["dancing script"]),
  font("pacifico", "Pacifico", 'Pacifico, "Segoe Script", cursive', "helvetica", "Pacifico", "Script", ["pacifico"]),
  font("caveat", "Caveat", 'Caveat, "Segoe Script", cursive', "helvetica", "Caveat", "Script", ["caveat"]),
  font("satisfy", "Satisfy", 'Satisfy, "Segoe Script", cursive', "times", "Satisfy", "Script", ["satisfy"]),
  font("allura", "Allura", 'Allura, "Segoe Script", cursive', "times", "Allura", "Script", ["allura"]),
  font("alex-brush", "Alex Brush", '"Alex Brush", "Segoe Script", cursive', "times", "Alex Brush", "Script", ["alex brush"]),
  font("cookie", "Cookie", 'Cookie, "Segoe Script", cursive', "times", "Cookie", "Script", ["cookie"]),
  font("lobster", "Lobster", 'Lobster, "Segoe Script", cursive', "helvetica", "Lobster", "Script", ["lobster"]),
  font("righteous", "Righteous", 'Righteous, "Helvetica Neue", sans-serif', "helvetica", "Righteous", "Display", ["righteous"]),
  font("fredoka", "Fredoka", 'Fredoka, "Helvetica Neue", sans-serif', "helvetica", "Fredoka", "Display", ["fredoka"]),
  font("baloo-2", "Baloo 2", '"Baloo 2", "Helvetica Neue", sans-serif', "helvetica", "Baloo 2", "Display", ["baloo 2", "baloo"]),
  font("comfortaa", "Comfortaa", 'Comfortaa, "Helvetica Neue", sans-serif', "helvetica", "Comfortaa", "Display", ["comfortaa"]),
  font("quicksand", "Quicksand", 'Quicksand, "Helvetica Neue", sans-serif', "helvetica", "Quicksand", "Display", ["quicksand"]),
  font("josefin-sans", "Josefin Sans", '"Josefin Sans", "Helvetica Neue", sans-serif', "helvetica", "Josefin Sans", "Display", ["josefin sans"]),
  font("orbitron", "Orbitron", 'Orbitron, "Helvetica Neue", sans-serif', "helvetica", "Orbitron", "Display", ["orbitron"]),
  font("audiowide", "Audiowide", 'Audiowide, "Helvetica Neue", sans-serif', "helvetica", "Audiowide", "Display", ["audiowide"]),
  font("alata", "Alata", 'Alata, "Helvetica Neue", sans-serif', "helvetica", "Alata", "Sans", ["alata"]),
  font("mulish", "Mulish", 'Mulish, "Helvetica Neue", sans-serif', "helvetica", "Mulish", "Sans", ["mulish"]),
  font("karla", "Karla", 'Karla, "Helvetica Neue", sans-serif', "helvetica", "Karla", "Sans", ["karla"]),
  font("rubik", "Rubik", 'Rubik, "Helvetica Neue", sans-serif', "helvetica", "Rubik", "Sans", ["rubik"]),
  font("heebo", "Heebo", 'Heebo, "Helvetica Neue", sans-serif', "helvetica", "Heebo", "Sans", ["heebo"]),
  font("assistant", "Assistant", 'Assistant, "Helvetica Neue", sans-serif', "helvetica", "Assistant", "Sans", ["assistant"]),
  font("cabin", "Cabin", 'Cabin, "Helvetica Neue", sans-serif', "helvetica", "Cabin", "Sans", ["cabin"]),
  font("hind", "Hind", 'Hind, "Helvetica Neue", sans-serif', "helvetica", "Hind", "Sans", ["hind"]),
  font("mukta", "Mukta", 'Mukta, "Helvetica Neue", sans-serif', "helvetica", "Mukta", "Sans", ["mukta"]),
  font("titillium-web", "Titillium Web", '"Titillium Web", "Helvetica Neue", sans-serif', "helvetica", "Titillium Web", "Sans", ["titillium web", "titillium"]),
  font("exo-2", "Exo 2", '"Exo 2", "Helvetica Neue", sans-serif', "helvetica", "Exo 2", "Sans", ["exo 2", "exo"]),
];

export const FONT_FAMILIES: FontKey[] = FONT_CATALOG.map((entry) => entry.key);

export const FONT_GROUPS: Array<{
  category: string;
  fonts: Array<{ key: string; label: string }>;
}> = (() => {
  const groups: Array<{
    category: string;
    fonts: Array<{ key: string; label: string }>;
  }> = [];
  for (const entry of FONT_CATALOG) {
    let group = groups.find((item) => item.category === entry.category);
    if (!group) {
      group = { category: entry.category, fonts: [] };
      groups.push(group);
    }
    group.fonts.push({ key: entry.key, label: entry.label });
  }
  return groups;
})();

export const FONT_STACKS: Record<string, string> = Object.fromEntries(
  FONT_CATALOG.map((entry) => [entry.key, entry.stack]),
);

export const FONT_LABELS: Record<string, string> = Object.fromEntries(
  FONT_CATALOG.map((entry) => [entry.key, entry.label]),
);

export const PDF_FONT_NAMES: Record<string, string> = Object.fromEntries(
  FONT_CATALOG.map((entry) => [entry.key, entry.pdf]),
);

export const DOCX_FONT_NAMES: Record<string, string> = Object.fromEntries(
  FONT_CATALOG.map((entry) => [entry.key, entry.docx]),
);

const FONT_ALIASES: Record<string, string> = (() => {
  const aliases: Record<string, string> = {};
  // Specific faces win over the legacy generic families, so iterate in
  // reverse and let the first (most specific) alias stick. Word names are
  // deliberately not aliases: several faces share one (e.g. Helvetica and
  // Arial both export as Arial), and the font name itself should win.
  for (const entry of [...FONT_CATALOG].reverse()) {
    for (const value of [entry.key, entry.label, ...entry.aliases]) {
      const normalized = normalizeFontName(value);
      if (normalized && !aliases[normalized]) aliases[normalized] = entry.key;
    }
  }
  return aliases;
})();

export function cleanFontName(name: string): string {
  let value = name.trim().replace(/^[A-Z]{6}\+/i, "");
  value = value.replace(/(?:PSMT|PS|MT)$/i, "");
  value = value.replace(/[-_]+/g, " ");
  value = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  value = value.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  return value.replace(/\s+/g, " ").trim();
}

export function normalizeFontName(name: string): string {
  return cleanFontName(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

export function slugifyFontName(name: string): string {
  return cleanFontName(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function resolveFontKey(
  fontFamily?: string | null,
  fontName?: string | null,
): FontKey {
  const candidates = [fontFamily, fontName].filter(
    (value): value is string => Boolean(value && value.trim()),
  );
  for (const candidate of candidates) {
    const normalized = normalizeFontName(candidate);
    if (FONT_ALIASES[normalized]) return FONT_ALIASES[normalized];
    if (FONT_STACKS[candidate]) return candidate;
    const cleaned = cleanFontName(candidate);
    if (FONT_STACKS[cleaned]) return cleaned;
    const slug = slugifyFontName(candidate);
    if (FONT_STACKS[slug]) return slug;
  }

  const probe = normalizeFontName(candidates[0] ?? "");
  if (/mono|courier|consolas|menlo|monaco|code|typewriter/.test(probe)) {
    return "mono";
  }
  if (
    /serif|times|georgia|garamond|cambria|palatino|book|baskerville|caslon|minion|didot|bodoni|playfair|merriweather|lora|crimson|libre|charter|rockwell|slab/.test(
      probe,
    )
  ) {
    return "serif";
  }
  const first = candidates[0];
  if (first && cleanFontName(first).length >= 3) {
    return slugifyFontName(first);
  }
  return "sans";
}

export function resolveFontRequest(name: string): {
  fontFamily: FontKey;
  fontName?: string;
} {
  const cleaned = cleanFontName(name);
  const normalized = normalizeFontName(name);
  const known =
    FONT_ALIASES[normalized] ??
    FONT_STACKS[name] ??
    FONT_STACKS[cleaned] ??
    FONT_STACKS[slugifyFontName(name)];
  if (known) return { fontFamily: known };
  return { fontFamily: slugifyFontName(name), fontName: cleaned };
}

export function getFontStack(
  fontFamily?: string | null,
  fontName?: string | null,
): string {
  if (fontFamily && FONT_STACKS[fontFamily]) return FONT_STACKS[fontFamily];
  if (fontName) return `"${fontName}", sans-serif`;
  if (fontFamily) return `"${cleanFontName(fontFamily)}", sans-serif`;
  return FONT_STACKS.sans;
}

export function getFontLabel(
  fontFamily?: string | null,
  fontName?: string | null,
): string {
  if (fontFamily && FONT_LABELS[fontFamily]) return FONT_LABELS[fontFamily];
  if (fontName) return fontName;
  if (fontFamily) return cleanFontName(fontFamily);
  return "Sans · Helvetica";
}

function inferPdfFontName(name: string): string {
  const normalized = normalizeFontName(name);
  if (/mono|courier|consolas|menlo|monaco|code|typewriter/.test(normalized)) {
    return "courier";
  }
  if (
    /serif|times|georgia|garamond|cambria|palatino|book|baskerville|caslon|minion|didot|bodoni|playfair|merriweather|lora|crimson|libre|charter|rockwell|slab|vibes|script|satisfy|allura|brush|cookie|cormorant|spectral|vollkorn|cinzel|marcellus/.test(
      normalized,
    )
  ) {
    return "times";
  }
  return "helvetica";
}

export function getPdfFontName(
  fontFamily?: string | null,
  fontName?: string | null,
): string {
  if (fontFamily && PDF_FONT_NAMES[fontFamily]) {
    return PDF_FONT_NAMES[fontFamily];
  }
  return inferPdfFontName(fontName ?? fontFamily ?? "");
}

export function getDocxFontName(
  fontFamily?: string | null,
  fontName?: string | null,
): string {
  if (fontFamily && DOCX_FONT_NAMES[fontFamily]) {
    return DOCX_FONT_NAMES[fontFamily];
  }
  return fontName ?? cleanFontName(fontFamily ?? "") ?? "Arial";
}

export function normalizeHexColor(value: string, fallback = "#17211c"): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  return match ? `#${match[1].toLowerCase()}` : fallback;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}
