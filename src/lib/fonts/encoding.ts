/**
 * What the glyph names of a PDF's single-byte fonts stand for, so letters a
 * font carries can be typed even if no page shows them.
 */

const ASCII =
  "space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde";

const LATIN_1 =
  "exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot - registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown Agrave Aacute Acircumflex Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis Eth Ntilde Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis";

const OTHERS: Record<string, number> = {
  Euro: 0x20ac,
  quotesinglbase: 0x201a,
  florin: 0x192,
  quotedblbase: 0x201e,
  ellipsis: 0x2026,
  dagger: 0x2020,
  daggerdbl: 0x2021,
  circumflex: 0x2c6,
  perthousand: 0x2030,
  Scaron: 0x160,
  guilsinglleft: 0x2039,
  OE: 0x152,
  Zcaron: 0x17d,
  quoteleft: 0x2018,
  quoteright: 0x2019,
  quotedblleft: 0x201c,
  quotedblright: 0x201d,
  bullet: 0x2022,
  endash: 0x2013,
  emdash: 0x2014,
  tilde: 0x2dc,
  trademark: 0x2122,
  scaron: 0x161,
  guilsinglright: 0x203a,
  oe: 0x153,
  zcaron: 0x17e,
  Ydieresis: 0x178,
  minus: 0x2212,
  fraction: 0x2044,
  dotlessi: 0x131,
  Lslash: 0x141,
  lslash: 0x142,
};

const NAMES = new Map<string, number>([
  ...ASCII.split(" ").map((name, i): [string, number] => [name, 0x20 + i]),
  ...LATIN_1.split(" ").map((name, i): [string, number] => [name, 0xa1 + i]),
  ...Object.entries(OTHERS),
]);

export function unicodeOfGlyphName(name: string): number | null {
  const known = NAMES.get(name);
  if (known !== undefined) return known;
  const hex = /^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6}))$/.exec(name);
  return hex ? parseInt(hex[1] ?? hex[2], 16) : null;
}
