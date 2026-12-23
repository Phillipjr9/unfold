/**
 * Just enough TrueType/OpenType plumbing to reuse the fonts inside a PDF: read
 * the tables, swap in a Unicode character map, and unpack WOFF files.
 */

export type Sfnt = { flavor: number; tables: Map<string, Uint8Array> };

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const tagAt = (bytes: Uint8Array, offset: number) =>
  String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
const align4 = (value: number) => (value + 3) & ~3;

export function readSfnt(bytes: Uint8Array): Sfnt {
  const data = view(bytes);
  const flavor = data.getUint32(0);
  const tables = new Map<string, Uint8Array>();
  for (let i = 0; i < data.getUint16(4); i += 1) {
    const record = 12 + i * 16;
    const offset = data.getUint32(record + 8);
    const length = data.getUint32(record + 12);
    tables.set(tagAt(bytes, record), bytes.subarray(offset, offset + length));
  }
  return { flavor, tables };
}

function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum =
      (sum +
        (((bytes[i] << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0)) >>>
      0;
  }
  return sum;
}

export function writeSfnt({ flavor, tables }: Sfnt): Uint8Array {
  const tags = [...tables.keys()].sort();
  const headerSize = 12 + tags.length * 16;
  const size = tags.reduce((total, tag) => total + align4(tables.get(tag)!.length), headerSize);
  const output = new Uint8Array(size);
  const data = view(output);

  const power = 2 ** Math.floor(Math.log2(tags.length));
  data.setUint32(0, flavor);
  data.setUint16(4, tags.length);
  data.setUint16(6, power * 16);
  data.setUint16(8, Math.log2(power));
  data.setUint16(10, tags.length * 16 - power * 16);

  let offset = headerSize;
  let headOffset = -1;
  tags.forEach((tag, index) => {
    const table = tables.get(tag)!;
    output.set(table, offset);
    if (tag === "head") {
      headOffset = offset;
      data.setUint32(offset + 8, 0); // checkSumAdjustment is computed last
    }
    const record = 12 + index * 16;
    for (let i = 0; i < 4; i += 1) output[record + i] = tag.charCodeAt(i);
    data.setUint32(record + 4, checksum(output.subarray(offset, offset + table.length)));
    data.setUint32(record + 8, offset);
    data.setUint32(record + 12, table.length);
    offset += align4(table.length);
  });

  if (headOffset >= 0) data.setUint32(headOffset + 8, (0xb1b0afba - checksum(output)) >>> 0);
  return output;
}

/** A lookup from code point to glyph id for the usual cmap formats. */
export function readCmap(cmap: Uint8Array, { unicodeOnly = false } = {}): (codePoint: number) => number {
  const data = view(cmap);
  const subtables: number[] = [];
  for (let i = 0; i < data.getUint16(2); i += 1) {
    const platform = data.getUint16(4 + i * 8);
    const encoding = data.getUint16(4 + i * 8 + 2);
    // Others number letters their own way.
    if (unicodeOnly && !(platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10)))) continue;
    subtables.push(data.getUint32(4 + i * 8 + 4));
  }
  // Prefer the widest coverage first.
  subtables.sort((a, b) => [12, 4, 6, 0].indexOf(data.getUint16(a)) - [12, 4, 6, 0].indexOf(data.getUint16(b)));

  const lookups = subtables.map((start): ((code: number) => number) => {
    const format = data.getUint16(start);
    if (format === 12) {
      const groups = data.getUint32(start + 12);
      return (code) => {
        for (let i = 0; i < groups; i += 1) {
          const at = start + 16 + i * 12;
          const first = data.getUint32(at);
          if (code >= first && code <= data.getUint32(at + 4)) return data.getUint32(at + 8) + code - first;
        }
        return 0;
      };
    }
    if (format === 4) {
      const segments = data.getUint16(start + 6) / 2;
      const ends = start + 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const offsets = deltas + segments * 2;
      return (code) => {
        for (let i = 0; i < segments; i += 1) {
          if (code > data.getUint16(ends + i * 2)) continue;
          const first = data.getUint16(starts + i * 2);
          if (code < first) return 0;
          const delta = data.getInt16(deltas + i * 2);
          const rangeOffset = data.getUint16(offsets + i * 2);
          if (rangeOffset === 0) return (code + delta) & 0xffff;
          const at = offsets + i * 2 + rangeOffset + (code - first) * 2;
          if (at + 2 > cmap.length) return 0;
          const glyph = data.getUint16(at);
          return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
        }
        return 0;
      };
    }
    if (format === 6) {
      const first = data.getUint16(start + 6);
      const count = data.getUint16(start + 8);
      return (code) => (code >= first && code < first + count ? data.getUint16(start + 10 + (code - first) * 2) : 0);
    }
    if (format === 0) return (code) => (code < 256 ? cmap[start + 6 + code] : 0);
    return () => 0;
  });

  return (code) => {
    for (const lookup of lookups) {
      const glyph = lookup(code);
      if (glyph) return glyph;
    }
    return 0;
  };
}

/** Build a cmap table from code point → glyph id. */
export function buildCmap(mapping: Map<number, number>): Uint8Array {
  const entries = [...mapping].sort((a, b) => a[0] - b[0]);
  const runs: Array<{ start: number; end: number; glyph: number }> = [];
  for (const [code, glyph] of entries) {
    const last = runs[runs.length - 1];
    if (last && code === last.end + 1 && glyph === last.glyph + (code - last.start)) last.end = code;
    else runs.push({ start: code, end: code, glyph });
  }

  // Format 4 covers the basic plane and must end with a 0xFFFF segment.
  const basic = runs.filter((run) => run.start < 0xffff).map((run) => ({ ...run, end: Math.min(run.end, 0xfffe) }));
  basic.push({ start: 0xffff, end: 0xffff, glyph: 0 });
  const count = basic.length;
  const format4 = new Uint8Array(16 + count * 8);
  const four = view(format4);
  const power = 2 ** Math.floor(Math.log2(count));
  four.setUint16(0, 4);
  four.setUint16(2, format4.length);
  four.setUint16(6, count * 2);
  four.setUint16(8, power * 2);
  four.setUint16(10, Math.log2(power));
  four.setUint16(12, count * 2 - power * 2);
  basic.forEach((run, i) => {
    four.setUint16(14 + i * 2, run.end);
    four.setUint16(16 + count * 2 + i * 2, run.start);
    four.setUint16(16 + count * 4 + i * 2, run.start === 0xffff ? 1 : (run.glyph - run.start) & 0xffff);
  });

  const subtables: Array<{ encoding: number; data: Uint8Array }> = [{ encoding: 1, data: format4 }];
  if (entries.some(([code]) => code > 0xffff)) {
    const format12 = new Uint8Array(16 + runs.length * 12);
    const twelve = view(format12);
    twelve.setUint16(0, 12);
    twelve.setUint32(4, format12.length);
    twelve.setUint32(12, runs.length);
    runs.forEach((run, i) => {
      twelve.setUint32(16 + i * 12, run.start);
      twelve.setUint32(20 + i * 12, run.end);
      twelve.setUint32(24 + i * 12, run.glyph);
    });
    subtables.push({ encoding: 10, data: format12 });
  }

  const headerSize = 4 + subtables.length * 8;
  const output = new Uint8Array(headerSize + subtables.reduce((total, table) => total + table.data.length, 0));
  const data = view(output);
  data.setUint16(2, subtables.length);
  let offset = headerSize;
  subtables.forEach((table, i) => {
    data.setUint16(4 + i * 8, 3); // Windows platform
    data.setUint16(6 + i * 8, table.encoding);
    data.setUint32(8 + i * 8, offset);
    output.set(table.data, offset);
    offset += table.data.length;
  });
  return output;
}

/**
 * Append a blank glyph with the given advance (in thousandths of an em) and
 * return its id. TrueType outlines only; others are left as they are.
 */
function addBlankGlyph({ tables }: Sfnt, advance: number): number | null {
  const [head, hhea, hmtx, maxp, loca] = ["head", "hhea", "hmtx", "maxp", "loca"].map((tag) => tables.get(tag));
  if (!tables.has("glyf") || !head || !hhea || !hmtx || !maxp || !loca) return null;
  const count = view(maxp).getUint16(4);
  const measured = view(hhea).getUint16(34);
  if (count >= 0xffff || measured === 0) return null;

  // Give every glyph its own advance, then add the new one.
  const metrics = view(hmtx);
  const nextMetrics = new Uint8Array((count + 1) * 4);
  const next = view(nextMetrics);
  for (let glyph = 0; glyph < count; glyph += 1) {
    next.setUint16(glyph * 4, metrics.getUint16(Math.min(glyph, measured - 1) * 4));
    next.setInt16(
      glyph * 4 + 2,
      metrics.getInt16(glyph < measured ? glyph * 4 + 2 : measured * 4 + (glyph - measured) * 2),
    );
  }
  next.setUint16(count * 4, Math.round((advance * view(head).getUint16(18)) / 1000));

  // The new glyph starts and ends where the last one ended, so it is empty.
  const step = view(head).getInt16(50) === 1 ? 4 : 2;
  const nextLoca = new Uint8Array((count + 2) * step);
  nextLoca.set(loca.subarray(0, (count + 1) * step));
  nextLoca.set(loca.subarray(count * step, (count + 1) * step), (count + 1) * step);

  const nextHhea = hhea.slice();
  view(nextHhea).setUint16(34, count + 1);
  const nextMaxp = maxp.slice();
  view(nextMaxp).setUint16(4, count + 1);
  tables.set("hmtx", nextMetrics);
  tables.set("loca", nextLoca);
  tables.set("hhea", nextHhea);
  tables.set("maxp", nextMaxp);

  // A version 2 post table lists every glyph by name; version 3 lists none.
  const post = tables.get("post");
  if (post && view(post).getUint32(0) !== 0x00030000) {
    const short = post.slice(0, 32);
    view(short).setUint32(0, 0x00030000);
    tables.set("post", short);
  }
  return count;
}

/** Ranges a person might type: Latin, Greek, Cyrillic, punctuation and symbols. */
const TYPEABLE = [
  [0x20, 0x7e],
  [0xa0, 0x52f],
  [0x1e00, 0x1fff],
  [0x2000, 0x27bf],
  [0xfb00, 0xfb06],
];

/**
 * Every letter a font file's own character map can name, with its glyph id.
 * Empty for fonts without a Unicode map or without TrueType outlines, and
 * glyphs emptied by subsetting are left out.
 */
export function unicodeGlyphs(font: Uint8Array): Map<number, number> {
  const found = new Map<number, number>();
  const { tables } = readSfnt(font);
  const [cmap, glyf, head, loca, maxp] = ["cmap", "glyf", "head", "loca", "maxp"].map((tag) => tables.get(tag));
  if (!cmap || !glyf || !head || !loca || !maxp) return found;
  const lookup = readCmap(cmap, { unicodeOnly: true });
  const count = view(maxp).getUint16(4);
  const long = view(head).getInt16(50) === 1;
  const at = (glyph: number) => (long ? view(loca).getUint32(glyph * 4) : view(loca).getUint16(glyph * 2) * 2);
  for (const [first, last] of TYPEABLE) {
    for (let code = first; code <= last; code += 1) {
      const glyph = lookup(code);
      if (!glyph || glyph >= count) continue;
      // Trimmed fonts may keep a letter listed but with nothing drawn for it.
      const drawn = at(glyph + 1) > at(glyph) && view(glyf).getInt16(at(glyph)) !== 0;
      if (drawn || /\s/.test(String.fromCodePoint(code))) found.set(code, glyph);
    }
  }
  return found;
}

/**
 * pdf.js converts embedded fonts to OpenType but addresses glyphs by private
 * code points. Re-point the character map at real Unicode so ordinary text can
 * be typed in the document's own font. `chars` is what the copy can draw.
 */
export function remapFont(
  font: Uint8Array,
  unicodeToPrivate: Map<number, number>,
  /** The PDF's width for a space, in thousandths of an em. */
  spaceWidth?: number,
  /** More letters, by glyph id: ones the file's own map names. */
  named?: Map<number, number>,
): { bytes: Uint8Array; chars: number[] } | null {
  const sfnt = readSfnt(font);
  const cmap = sfnt.tables.get("cmap");
  if (!cmap) return null;
  const lookup = readCmap(cmap);
  const mapping = new Map<number, number>();
  for (const [unicode, fontChar] of unicodeToPrivate) {
    const glyph = lookup(fontChar);
    if (glyph) mapping.set(unicode, glyph);
  }
  if (mapping.size === 0) return null;
  // Glyph ids survive the conversion of TrueType fonts. What pages showed wins.
  for (const [unicode, glyph] of named ?? []) if (!mapping.has(unicode)) mapping.set(unicode, glyph);
  // pdf.js leaves blank glyphs out of the map, so the space needs its own.
  if (!mapping.has(0x20) && spaceWidth) {
    const space = addBlankGlyph(sfnt, spaceWidth);
    if (space !== null) {
      mapping.set(0x20, space);
      if (!mapping.has(0xa0)) mapping.set(0xa0, space);
    }
  }
  sfnt.tables.set("cmap", buildCmap(mapping));
  return { bytes: writeSfnt(sfnt), chars: [...mapping.keys()] };
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** WOFF is an sfnt with each table deflated; PDF files need the plain form. */
export async function woffToSfnt(woff: Uint8Array): Promise<Uint8Array> {
  const data = view(woff);
  if (tagAt(woff, 0) !== "wOFF") return woff;
  const tables = new Map<string, Uint8Array>();
  for (let i = 0; i < data.getUint16(12); i += 1) {
    const record = 44 + i * 20;
    const offset = data.getUint32(record + 4);
    const stored = data.getUint32(record + 8);
    const length = data.getUint32(record + 12);
    const bytes = woff.subarray(offset, offset + stored);
    tables.set(tagAt(woff, record), stored < length ? await inflate(bytes) : bytes);
  }
  return writeSfnt({ flavor: data.getUint32(4), tables });
}

/** Where CFF's per-glyph outlines start: glyph `i` runs from `at[i]` to `at[i + 1]`. */
function charStrings(cff: Uint8Array): number[] {
  const data = view(cff);
  /** A CFF INDEX: a count, then offsets to that many pieces of data. */
  const index = (start: number) => {
    const count = data.getUint16(start);
    if (count === 0) return { at: [], end: start + 2 };
    const size = cff[start + 2];
    const base = start + 2 + (count + 1) * size;
    const at = Array.from({ length: count + 1 }, (_, i) =>
      cff.subarray(start + 3 + i * size, start + 3 + (i + 1) * size).reduce((value, byte) => value * 256 + byte, 0),
    ).map((offset) => base + offset);
    return { at, end: at[count] };
  };

  const top = index(index(cff[2]).end);
  // The first font's settings: numbers, each group followed by what they set.
  let numbers: number[] = [];
  for (let i = top.at[0]; i < top.at[1]; ) {
    const byte = cff[i];
    if (byte <= 21) {
      if (byte === 17) return index(numbers[numbers.length - 1]).at;
      numbers = [];
      i += byte === 12 ? 2 : 1;
    } else if (byte === 28) {
      numbers.push(data.getInt16(i + 1));
      i += 3;
    } else if (byte === 29) {
      numbers.push(data.getInt32(i + 1));
      i += 5;
    } else if (byte === 30) {
      i += 1;
      while (i < top.at[1] && (cff[i] & 0x0f) !== 0x0f && cff[i] >> 4 !== 0x0f) i += 1;
      i += 1;
      numbers.push(0);
    } else if (byte < 247) {
      numbers.push(byte - 139);
      i += 1;
    } else {
      numbers.push(byte < 251 ? (byte - 247) * 256 + cff[i + 1] + 108 : -(byte - 251) * 256 - cff[i + 1] - 108);
      i += 2;
    }
  }
  return [];
}

/**
 * Empty the outlines of every glyph not in `keep`, so a PDF carries only the
 * letters it shows. Glyph ids stay as they were.
 */
export function keepGlyphs(font: Uint8Array, keep: Set<number>): Uint8Array {
  const sfnt = readSfnt(font);
  const { tables } = sfnt;
  tables.delete("DSIG"); // a signature of the whole file, no longer true
  const [glyf, head, loca, maxp] = ["glyf", "head", "loca", "maxp"].map((tag) => tables.get(tag));
  const wanted = new Set([0, ...keep]);

  if (glyf && head && loca && maxp) {
    const long = view(head).getInt16(50) === 1;
    const at = (glyph: number) => (long ? view(loca).getUint32(glyph * 4) : view(loca).getUint16(glyph * 2) * 2);
    const count = view(maxp).getUint16(4);
    // Accented letters are often built from other glyphs; those stay too.
    // (A set being walked also visits what is added to it on the way.)
    for (const glyph of wanted) {
      if (glyph >= count || at(glyph + 1) - at(glyph) < 10) continue;
      const data = view(glyf.subarray(at(glyph), at(glyph + 1)));
      if (data.getInt16(0) >= 0) continue;
      let offset = 10;
      let flags: number;
      do {
        flags = data.getUint16(offset);
        wanted.add(data.getUint16(offset + 2));
        offset += 4 + (flags & 0x01 ? 4 : 2) + (flags & 0x08 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
      } while (flags & 0x20);
    }
    const trimmed = glyf.slice();
    for (let glyph = 0; glyph < count; glyph += 1) {
      if (!wanted.has(glyph)) trimmed.fill(0, at(glyph), at(glyph + 1));
    }
    tables.set("glyf", trimmed);
  } else {
    const cff = tables.get("CFF ")?.slice();
    if (!cff) return font;
    const at = charStrings(cff);
    for (let glyph = 0; glyph < at.length - 1; glyph += 1) {
      // Every byte "end of outline": nothing is drawn, and the offsets still hold.
      if (!wanted.has(glyph)) cff.fill(14, at[glyph], at[glyph + 1]);
    }
    tables.set("CFF ", cff);
  }
  return writeSfnt(sfnt);
}
