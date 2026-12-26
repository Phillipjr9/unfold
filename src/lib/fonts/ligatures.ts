/**
 * Letters some fonts draw joined, as one glyph. A PDF set that way keeps them
 * that way when its text is retyped: split, "fi" shows a second dot and takes
 * more room.
 */

/** The ligatures Unicode also has as one character. Longest first, so "ffi" isn't read as "ff" and then "i". */
export const LIGATURES: ReadonlyArray<[letters: string, form: number]> = [
  ["ffi", 0xfb03],
  ["ffl", 0xfb04],
  ["ff", 0xfb00],
  ["fi", 0xfb01],
  ["fl", 0xfb02],
];

/** The letters a glyph read as `unicode` joins, if it is a ligature: "fi", but also "ti" or "tt". */
export function ligatureOf(unicode: string): string | null {
  const letters = /^[\uFB00-\uFB06]$/.test(unicode) ? unicode.normalize("NFKC") : unicode;
  return /^[A-Za-z]{2,4}$/.test(letters) ? letters : null;
}

/** `text` with each of `joined` written as its one-character form, for a font that has no other way to join them. */
export function ligate(text: string, joined: readonly string[] | undefined): string {
  if (!joined?.length) return text;
  return LIGATURES.reduce(
    (out, [letters, form]) => (joined.includes(letters) ? out.replaceAll(letters, String.fromCodePoint(form)) : out),
    text,
  );
}
