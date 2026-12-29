import { getFontLabel, resolveFontRequest } from "@/lib/format";
import type {
  AiBlockInput,
  AiEdit,
  AiScope,
  BlockStyle,
} from "@/lib/types";
import {
  limitToSentences,
  limitToWords,
  missingNumbers,
  parseAiConstraints,
} from "./constraints";
import {
  applyDateActionToText,
  findDateTokens,
  formatDateLong,
  inferNumericOrder,
  latestFullDate,
  parseDateInstruction,
} from "./dates";
import {
  hasScriptFont,
  hasSignatureCue,
  isDateLikeText,
  isNameLikeText,
  isSignatureLabel,
  signatureLineValue,
} from "@/lib/signature";

type LocalResult = { edits: AiEdit[]; message: string };
type TextMap = [RegExp, string];

const BULLET_PREFIX =
  /^(\s*(?:[•▪◦‣·●○]|[-–—]{1,2}|\d{1,2}[.)]|[a-zA-Z][.)])\s+)/;

const ABBREVIATIONS = [
  "e.g.",
  "i.e.",
  "etc.",
  "vs.",
  "mr.",
  "mrs.",
  "ms.",
  "dr.",
  "prof.",
  "fig.",
  "u.s.",
  "u.k.",
];

const STOP_WORDS = new Set(
  "a an and are as at be been being but by for from had has have he her his how i if in into is it its may more most no not of on one only or other our out over said she so some such than that the their them then there these they this those to too two up us very was we were what when where which while who will with would you your".split(
    " ",
  ),
);

const TYPO_MAP: TextMap[] = [
  [/\bteh\b/gi, "the"],
  [/\brecieve\b/gi, "receive"],
  [/\bseperate\b/gi, "separate"],
  [/\bdefinately\b/gi, "definitely"],
  [/\boccured\b/gi, "occurred"],
  [/\baccomodate\b/gi, "accommodate"],
  [/\bneccessary\b/gi, "necessary"],
  [/\buntill\b/gi, "until"],
  [/\bbecuase\b/gi, "because"],
  [/\bthier\b/gi, "their"],
  [/\bwich\b/gi, "which"],
  [/\balot\b/gi, "a lot"],
  [/\bgoverment\b/gi, "government"],
  [/\benviroment\b/gi, "environment"],
  [/\bconcensus\b/gi, "consensus"],
  [/\bcomittment\b/gi, "commitment"],
  [/\bresponsable\b/gi, "responsible"],
  [/\btomorow\b/gi, "tomorrow"],
  [/\badress\b/gi, "address"],
  [/\bbeleive\b/gi, "believe"],
  [/\bbuisness\b/gi, "business"],
  [/\bsucessful\b/gi, "successful"],
  [/\bwritting\b/gi, "writing"],
  [/\bcomming\b/gi, "coming"],
  [/\bdont\b/gi, "don't"],
  [/\bdoesnt\b/gi, "doesn't"],
  [/\bdidnt\b/gi, "didn't"],
  [/\bisnt\b/gi, "isn't"],
  [/\barent\b/gi, "aren't"],
  [/\bwasnt\b/gi, "wasn't"],
  [/\bwerent\b/gi, "weren't"],
  [/\bcouldnt\b/gi, "couldn't"],
  [/\bshouldnt\b/gi, "shouldn't"],
  [/\bwouldnt\b/gi, "wouldn't"],
  [/\bhavent\b/gi, "haven't"],
  [/\bhasnt\b/gi, "hasn't"],
  [/\bwont\b/gi, "won't"],
  [/\bim\b/gi, "I'm"],
  [/\bive\b/gi, "I've"],
  [/\byoure\b/gi, "you're"],
  [/\btheyre\b/gi, "they're"],
  [/\bweve\b/gi, "we've"],
  [/\brecieved\b/gi, "received"],
  [/\brecieving\b/gi, "receiving"],
  [/\bseperated\b/gi, "separated"],
  [/\bseperately\b/gi, "separately"],
  [/\boccured\b/gi, "occurred"],
  [/\badresses\b/gi, "addresses"],
  [/\bgoverments\b/gi, "governments"],
  [/\btheirselves\b/gi, "themselves"],
  [/\bdependant\b/gi, "dependent"],
  [/\bindependant\b/gi, "independent"],
  [/\bcompletly\b/gi, "completely"],
  [/\bexistance\b/gi, "existence"],
  [/\bprefered\b/gi, "preferred"],
  [/\brefering\b/gi, "referring"],
];

const CONTRACTION_EXPANSIONS: TextMap[] = [
  [/\bcan['’]t\b/gi, "cannot"],
  [/\bwon['’]t\b/gi, "will not"],
  [/\bshan['’]t\b/gi, "shall not"],
  [/\bdon['’]t\b/gi, "do not"],
  [/\bdoesn['’]t\b/gi, "does not"],
  [/\bdidn['’]t\b/gi, "did not"],
  [/\bisn['’]t\b/gi, "is not"],
  [/\baren['’]t\b/gi, "are not"],
  [/\bwasn['’]t\b/gi, "was not"],
  [/\bweren['’]t\b/gi, "were not"],
  [/\bhaven['’]t\b/gi, "have not"],
  [/\bhasn['’]t\b/gi, "has not"],
  [/\bwouldn['’]t\b/gi, "would not"],
  [/\bcouldn['’]t\b/gi, "could not"],
  [/\bshouldn['’]t\b/gi, "should not"],
  [/\bwe['’]re\b/gi, "we are"],
  [/\bwe['’]ve\b/gi, "we have"],
  [/\bwe['’]ll\b/gi, "we will"],
  [/\bwe['’]d\b/gi, "we would"],
  [/\bthey['’]re\b/gi, "they are"],
  [/\bthey['’]ve\b/gi, "they have"],
  [/\bthey['’]ll\b/gi, "they will"],
  [/\byou['’]re\b/gi, "you are"],
  [/\byou['’]ve\b/gi, "you have"],
  [/\byou['’]ll\b/gi, "you will"],
  [/\bit['’]s\b/gi, "it is"],
  [/\bthat['’]s\b/gi, "that is"],
  [/\bthere['’]s\b/gi, "there is"],
  [/\blet['’]s\b/gi, "let us"],
  [/\bI['’]m\b/g, "I am"],
  [/\bI['’]ve\b/g, "I have"],
  [/\bI['’]d\b/g, "I would"],
  [/\bI['’]ll\b/g, "I will"],
];

const FORMAL_MAPS: TextMap[] = [
  [/\ba lot of\b/gi, "considerable"],
  [/\ba lot\b/gi, "considerably"],
  [/\bkids\b/gi, "children"],
  [/\bstuff\b/gi, "materials"],
  [/\bthings\b/gi, "items"],
  [/\bbig\b/gi, "significant"],
  [/\bkind of\b/gi, "somewhat"],
  [/\bsort of\b/gi, "somewhat"],
  [/\bpretty\b/gi, "reasonably"],
  [/\bplus\b/gi, "and additionally"],
];

const FRIENDLY_MAPS: TextMap[] = [
  [/\butilize\b/gi, "use"],
  [/\bcommence\b/gi, "start"],
  [/\bassist\b/gi, "help"],
  [/\bpurchase\b/gi, "buy"],
  [/\bobtain\b/gi, "get"],
  [/\bsufficient\b/gi, "enough"],
  [/\bapproximately\b/gi, "about"],
  [/\bsubsequently\b/gi, "then"],
  [/\bfurthermore\b/gi, "also"],
  [/\btherefore\b/gi, "so"],
  [/\bhowever\b/gi, "but"],
  [/\bin order to\b/gi, "to"],
  [/\brequire\b/gi, "need"],
  [/\bdo not\b/gi, "don't"],
  [/\bcannot\b/gi, "can't"],
  [/\bit is\b/gi, "it's"],
  [/\bthat is\b/gi, "that's"],
  [/\bwe are\b/gi, "we're"],
  [/\byou are\b/gi, "you're"],
  [/\bwe have\b/gi, "we've"],
  [/\bwe will\b/gi, "we'll"],
  [/\byou will\b/gi, "you'll"],
  [/\bthey are\b/gi, "they're"],
  [/\bi am\b/gi, "I'm"],
];

const CONFIDENT_MAPS: TextMap[] = [
  [/\bwe would like to\b/gi, "we will"],
  [/\bwould like to\b/gi, "will"],
  [/\bwe are planning to\b/gi, "we will"],
  [/\bwe plan to\b/gi, "we will"],
  [/\baim to\b/gi, "will"],
  [/\bwe hope to\b/gi, "we will"],
  [/\bis going to\b/gi, "will"],
  [/\bare going to\b/gi, "will"],
  [/\bmight be able to\b/gi, "can"],
  [/\bmay be able to\b/gi, "can"],
  [/\b(?:i|we) think\b[\s,]*/gi, ""],
  [/\b(?:i|we) believe\b[\s,]*/gi, ""],
  [/\bit (?:seems|appears) that\b[\s,]*/gi, ""],
  [/\b(?:perhaps|maybe|possibly|hopefully)\b[\s,]*/gi, ""],
];

const CONCISE_MAPS: TextMap[] = [
  [/\bdue to the fact that\b/gi, "because"],
  [/\bat this point in time\b/gi, "now"],
  [/\bin the event that\b/gi, "if"],
  [/\bfor the purpose of\b/gi, "for"],
  [/\bin spite of the fact that\b/gi, "although"],
  [/\bhas the ability to\b/gi, "can"],
  [/\bare able to\b/gi, "can"],
  [/\bis able to\b/gi, "can"],
  [/\bon a regular basis\b/gi, "regularly"],
  [/\bwith regard to\b/gi, "on"],
  [/\bas a matter of fact\b/gi, "actually"],
  [/\bin the near future\b/gi, "soon"],
  [/\bthe majority of\b/gi, "most"],
  [/\ba number of\b/gi, "several"],
  [/\btake into consideration\b/gi, "consider"],
  [/\bmake a decision\b/gi, "decide"],
  [/\bit is important to note that\b/gi, ""],
  [/\bplease be advised that\b/gi, ""],
  [/\bwe would like to inform you that\b/gi, ""],
  [/\bin the process of\b/gi, ""],
  [/\bthe fact that\b/gi, "that"],
  [/\bin order to\b/gi, "to"],
  [/\bprior to\b/gi, "before"],
  [/\bsubsequent to\b/gi, "after"],
];

const SIMPLIFY_MAPS: TextMap[] = [
  [/\bapproximately\b/gi, "about"],
  [/\bnumerous\b/gi, "many"],
  [/\butilize\b/gi, "use"],
  [/\bdemonstrate\b/gi, "show"],
  [/\bfacilitate\b/gi, "help"],
  [/\bsubsequently\b/gi, "then"],
  [/\bprior to\b/gi, "before"],
  [/\bcommence\b/gi, "start"],
  [/\bterminate\b/gi, "end"],
  [/\bsufficient\b/gi, "enough"],
  [/\bobtain\b/gi, "get"],
  [/\bendeavor\b/gi, "try"],
  [/\bconsequently\b/gi, "so"],
  [/\bfurthermore\b/gi, "also"],
  [/\bnevertheless\b/gi, "still"],
  [/\bnotwithstanding\b/gi, "despite"],
  [/\bregardless of the fact that\b/gi, "although"],
  [/\bregarding\b/gi, "about"],
  [/\bin the event that\b/gi, "if"],
  [/\bwith regard to\b/gi, "about"],
  [/\bin order to\b/gi, "to"],
  [/\badditional\b/gi, "extra"],
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function maskAbbreviations(text: string): string {
  let masked = text;
  for (const abbreviation of ABBREVIATIONS) {
    const pattern = new RegExp(
      abbreviation.split(".").map(escapeRegex).join("\\u0000"),
      "gi",
    );
    masked = masked.replace(pattern, (match) => match.replace(/\./g, "\u0000"));
  }
  return masked;
}

function restoreDots(text: string): string {
  return text.replace(/\u0000/g, ".");
}

function matchReplacement(match: string, replacement: string): string {
  if (!replacement) return "";
  if (match.length > 1 && match === match.toUpperCase() && /[A-Z]/i.test(match)) {
    return replacement.toUpperCase();
  }
  if (/^[A-Z]/.test(match)) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function applyMaps(text: string, maps: TextMap[]): string {
  return maps.reduce(
    (value, [pattern, replacement]) =>
      value.replace(pattern, (match) => matchReplacement(match, replacement)),
    text,
  );
}

function polishSegment(segment: string): string {
  let text = segment.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return "";
  text = text.replace(/\s+([,.;:!?])/g, "$1");
  text = text.replace(/([,;])(?=[A-Za-zÀ-ÿ])/g, "$1 ");
  // A missing space after a full stop, before the next sentence's capital.
  text = text.replace(/([.!?])([A-ZÀ-Þ])/g, "$1 $2");
  // The same word typed twice in a row is almost always a slip of the fingers.
  text = text.replace(/\b([A-Za-zÀ-ÿ']+)([ \t]+)\1\b/gi, "$1");
  text = text.replace(/\bi\b/g, "I");
  text = text.replace(
    /\b(it|that|he|she|this)\s+dont\b/gi,
    (_match, pronoun: string) => `${pronoun} doesn't`,
  );
  text = applyMaps(text, TYPO_MAP);

  const masked = maskAbbreviations(text);
  const cased = masked
    .replace(/(^|[.!?]\s+)(["'(\[]*)([a-zà-ÿ])/g, (_match, lead, quote, letter) => {
      return `${lead as string}${quote as string}${(letter as string).toUpperCase()}`;
    })
    .replace(/^(["'(\[]*)([a-zà-ÿ])/, (_match, quote, letter) => {
      return `${quote as string}${(letter as string).toUpperCase()}`;
    });
  return restoreDots(cased);
}

function mapLines(text: string, transform: (content: string, line: string) => string): string {
  return text
    .split("\n")
    .map((line, index, lines) => {
      const prefix = BULLET_PREFIX.exec(line)?.[1] ?? "";
      const content = prefix ? line.slice(prefix.length) : line;
      const result = transform(content, line);
      // A line that carries on from the one before keeps its small letter.
      const carriesOn = index > 0 && !prefix && /^\p{Ll}/u.test(content) && !/[.!?]["')\]]*\s*$/.test(lines[index - 1]);
      return prefix + (carriesOn ? result.charAt(0).toLowerCase() + result.slice(1) : result);
    })
    .join("\n");
}

function polishText(text: string): string {
  return mapLines(text, polishSegment);
}

function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  for (const line of text.split(/\n+/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let masked = maskAbbreviations(trimmed).replace(/(\d)\.(\d)/g, "$1\u0000$2");
    masked = masked.replace(/\.{2,}/g, "\u0001");
    const found =
      masked.match(/[^.!?]+(?:[.!?]+["')\]]*)?/g) ?? [masked];
    for (const part of found) {
      const restored = restoreDots(part.replace(/\u0001/g, "..."))
        .replace(/\s+/g, " ")
        .trim();
      if (restored) sentences.push(restored);
    }
  }
  return sentences;
}

function wordsIn(text: string): string[] {
  return (text.toLowerCase().match(/[a-zà-ÿ']{3,}/g) ?? []).filter(
    (word) => !STOP_WORDS.has(word),
  );
}

function summarizeSegment(
  segment: string,
  ratio: number,
  preserve: { numbers: boolean; names: boolean } = { numbers: false, names: false },
): string | null {
  if (BULLET_PREFIX.test(segment.trim())) return null;
  const sentences = splitSentences(segment);
  if (sentences.length < 2) return null;
  const target = Math.max(1, Math.round(sentences.length * ratio));
  if (target >= sentences.length) return null;

  const frequencies = new Map<string, number>();
  for (const word of wordsIn(segment)) {
    frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
  }

  const scored = sentences.map((sentence, index) => {
    const words = wordsIn(sentence);
    const unique = new Set(words);
    let score = 0;
    for (const word of unique) score += frequencies.get(word) ?? 0;
    score = words.length ? score / Math.sqrt(words.length) : 0;
    if (index === 0) score += 3;
    if (index === sentences.length - 1) score += 1.2;
    if (/\d/.test(sentence)) score += preserve.numbers ? 4 : 1;
    if (preserve.names && properNamesIn(sentence).length > 0) score += 2;
    if (words.length < 4) score -= 2;
    return { sentence, score, index };
  });

  const chosen = new Set<number>([0]);
  // Sentences carrying numbers the person asked to keep go in first, even if
  // that takes the summary a little past its target length.
  if (preserve.numbers) {
    sentences.forEach((sentence, index) => {
      if (/\d/.test(sentence)) chosen.add(index);
    });
  }
  const rest = scored
    .slice(1)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  for (const item of rest) {
    if (chosen.size >= target) break;
    chosen.add(item.index);
  }
  return sentences
    .filter((_sentence, index) => chosen.has(index))
    .join(" ");
}

function formalText(text: string): string {
  let value = applyMaps(text, CONTRACTION_EXPANSIONS);
  value = applyMaps(value, FORMAL_MAPS);
  return polishText(value);
}

function friendlyText(text: string): string {
  let value = applyMaps(text, FRIENDLY_MAPS);
  value = applyMaps(value, SIMPLIFY_MAPS);
  return polishText(value);
}

function confidentText(text: string): string {
  let value = applyMaps(text, CONFIDENT_MAPS);
  value = value.replace(
    /\b(?:really|very|quite|actually|basically|simply|literally|just|honestly)\b[\s,]*/gi,
    "",
  );
  return polishText(value);
}

function tightenText(
  text: string,
  ratio: number,
  preserve: { numbers: boolean; names: boolean } = { numbers: false, names: false },
): string {
  return mapLines(text, (content) => {
    let value = polishSegment(content);
    value = applyMaps(value, CONCISE_MAPS);
    value = value.replace(
      /\b(?:really|very|quite|basically|actually|simply|literally)\b\s*/gi,
      "",
    );
    value = polishSegment(value);
    const summary = summarizeSegment(value, ratio, preserve);
    if (summary) value = polishSegment(summary);
    value = value.replace(/\s{2,}/g, " ").trim();
    return value;
  });
}

function simplifyText(text: string): string {
  return mapLines(text, (content) => {
    let value = polishSegment(applyMaps(content, SIMPLIFY_MAPS));
    const sentences = splitSentences(value);
    if (sentences.length > 0) {
      const simplified = sentences.map((sentence) => {
        if ((sentence.match(/\S+/g) ?? []).length <= 22) return sentence;
        const parts = sentence
          .split(/;\s+/)
          .map((part) => part.trim())
          .filter(Boolean);
        if (parts.length < 2) return sentence;
        return parts
          .map((part, index) => {
            if (index < parts.length - 1) {
              return `${part.replace(/[.!?;,\s]+$/, "")}.`;
            }
            return part;
          })
          .join(" ");
      });
      value = simplified.join(" ");
    }
    return polishSegment(value);
  });
}

function bulletize(
  text: string,
  minimumSentences: number,
  numbered = false,
): string | null {
  const sentences = splitSentences(text);
  if (sentences.length < minimumSentences) return null;
  const items = sentences
    .map((sentence) => sentence.replace(/^[•▪◦‣·●○]\s*/, "").trim())
    .filter(Boolean);
  if (items.length < minimumSentences) return null;
  return items
    .map((item, index) => (numbered ? `${index + 1}. ${item}` : `• ${item}`))
    .join("\n");
}

const SMALL_WORDS = new Set(
  "a an and as at but by for from in into nor of on or so the to up via with yet".split(" "),
);

function titleCaseWord(word: string): string {
  // Every word capitalised — the behaviour people mean by “title case” —
  // while all-caps acronyms keep their caps.
  if (/^[A-Z][A-Z0-9&]*$/.test(word) && word.length > 1) return word;
  return word
    .split("-")
    .map((part) => {
      if (!part || !/[A-Za-zÀ-ÿ]/.test(part)) return part;
      const lower = part.toLowerCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("-");
}

function titleCaseText(text: string): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => titleCaseWord(word))
    .join(" ");
}

/** Join list lines back into running prose. */
function paragraphize(text: string): string {
  const joined = text
    .split("\n")
    .map((line) => {
      const prefix = BULLET_PREFIX.exec(line)?.[1] ?? "";
      return (prefix ? line.slice(prefix.length) : line).trim();
    })
    .filter(Boolean)
    .join(" ");
  return polishSegment(joined);
}

/**
 * Capitalised names sitting mid-sentence — the words a faithful rewrite must
 * not lose. Sentence-opening words are left out wherever they appear.
 */
function properNamesIn(text: string): string[] {
  const names: string[] = [];
  const pattern = /[A-Z][a-zÀ-ÿ]+(?:\s+[A-Z][a-zÀ-ÿ]+)*/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const before = text.slice(0, match.index).trimEnd();
    if (before === "" || /[.!?]$/.test(before)) continue;
    names.push(match[0].toLowerCase());
  }
  return names;
}

/**
 * A headline drawn from the text itself: the opening clause of the first
 * substantial sentence, in title case, trimmed to headline length.
 */
function makeHeadline(text: string): string | null {
  const sentences = splitSentences(text).map((sentence) =>
    sentence.replace(BULLET_PREFIX, "").trim(),
  );
  const source =
    sentences.find((sentence) => (sentence.match(/\S+/g) ?? []).length >= 4) ??
    sentences[0];
  if (!source) return null;
  let clause = source.split(/[:;]/)[0].replace(/[.!?]+$/, "").trim();
  const comma = clause.indexOf(",");
  if (comma > 12) clause = clause.slice(0, comma).trim();
  const words = clause.split(/\s+/).filter(Boolean);
  while (
    words.length > 3 &&
    SMALL_WORDS.has(words[words.length - 1].toLowerCase().replace(/[^a-z]/gi, ""))
  ) {
    words.pop();
  }
  const headline = titleCaseText(words.slice(0, 10).join(" ")).replace(/[.!?,;:]+$/, "");
  return headline.length >= 3 ? headline : null;
}

function pickTitleBlock(blocks: AiBlockInput[]): AiBlockInput | null {
  const usable = blocks.filter((block) => block.text.trim().length > 0);
  if (usable.length === 0) return null;
  const sized = usable.filter(
    (block) => typeof block.fontSize === "number" && (block.fontSize ?? 0) > 0,
  );
  if (sized.length === 0) return usable[0];
  return [...sized].sort((a, b) => (b.fontSize ?? 0) - (a.fontSize ?? 0))[0];
}

function collectEdits(
  blocks: AiBlockInput[],
  transform: (block: AiBlockInput) => string | null,
): AiEdit[] {
  const edits: AiEdit[] = [];
  for (const block of blocks) {
    if (!block.text.trim()) continue;
    const next = transform(block);
    if (typeof next === "string" && next !== block.text) {
      edits.push({ blockId: block.id, text: next });
    }
  }
  return edits;
}

function countLabel(count: number): string {
  return `${count} ${count === 1 ? "block" : "blocks"}`;
}

function listPhrase(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

function parseQuoted(instruction: string): {
  replace?: { from: string; to: string };
  remove?: string;
} {
  // Normalise curly quotes and backticks so one pattern covers everything a
  // person is likely to type.
  const normalised = instruction.replace(/[“”‘’]/g, '"').replace(/`/g, '"');
  const replace = new RegExp(
    `(?:replace|change|swap)\\s+(?:all\\s+)?(?:the\\s+)?(?:word\\s+|phrase\\s+|text\\s+)?"([^"]+)"\\s+(?:with|to|for|into)\\s+"([^"]*)"`,
    "i",
  ).exec(normalised);
  if (replace) {
    return { replace: { from: replace[1], to: replace[2] } };
  }
  const remove = new RegExp(
    `(?:remove|delete|drop|erase)\\s+(?:all\\s+)?(?:the\\s+)?(?:word\\s+|phrase\\s+|text\\s+)?"([^"]+)"`,
    "i",
  ).exec(normalised);
  if (remove) return { remove: remove[1] };
  return {};
}

function applyReplacement(
  blocks: AiBlockInput[],
  edit: { kind: "replace"; from: string; to: string } | { kind: "remove"; phrase: string },
): AiEdit[] {
  const pattern = new RegExp(escapeRegex(edit.kind === "replace" ? edit.from : edit.phrase), "gi");
  return collectEdits(blocks, (block) => {
    const replaced = block.text.replace(pattern, (match) => {
      if (edit.kind === "remove") return "";
      return matchReplacement(match, edit.to);
    });
    // A document-wide find-and-replace must leave every other block alone,
    // including blocks that only differ because of a typo or spacing.
    if (replaced === block.text) return null;
    return polishText(replaced.replace(/[ \t]{2,}/g, " "));
  });
}

function parseStyleInstruction(
  instruction: string,
): Partial<BlockStyle> | null {
  const style: Partial<BlockStyle> = {};
  const normalized = instruction.replace(/[“”‘’]/g, '"');

  const fontMatch =
    /(?:change|set|use|switch|apply|make)\s+(?:the\s+)?(?:font|typeface|type)\s+(?:to|as)?\s*"?([^"\n]+?)"?(?:\s+font)?$/i.exec(
      normalized,
    ) ??
    /(?:font|typeface)\s*[:\-]\s*"?([^"\n]+?)"?$/i.exec(normalized) ??
    /\buse\s+([A-Za-z0-9][A-Za-z0-9 +\-]*?)\s+font\b/i.exec(normalized) ??
    /\bin\s+([A-Za-z0-9][A-Za-z0-9 +\-]*?)\s+font\b/i.exec(normalized) ??
    /\buse\s+([A-Za-z0-9][A-Za-z0-9 +\-]*?)\s+for\s+(?:this|that|it)\b/i.exec(
      normalized,
    ) ??
    /\bset\s+([A-Za-z0-9][A-Za-z0-9 +\-]*?)\s+as\s+(?:the\s+)?font\b/i.exec(
      normalized,
    );

  if (fontMatch) {
    const requested = fontMatch[1]
      .replace(/^(?:to|as)\s+/i, "")
      .replace(/\s+(?:font|typeface)$/i, "")
      .replace(/[\s.]+$/g, "")
      .trim();
    if (requested && !/^(size|weight)$/i.test(requested)) {
      const resolved = resolveFontRequest(requested);
      style.fontFamily = resolved.fontFamily;
      style.fontName = resolved.fontName;
    }
  }

  const sizeMatch =
    /font\s*size\s*(?:to\s*)?(\d+(?:\.\d+)?)/i.exec(normalized) ??
    /size\s*(?:to\s*)?(\d+(?:\.\d+)?)\s*(?:pt|points?)\b/i.exec(normalized);
  if (sizeMatch) {
    const size = Number(sizeMatch[1]);
    if (Number.isFinite(size)) style.fontSize = Math.min(200, Math.max(4, size));
  }

  const unbold =
    /\b(?:remove|drop|undo|without)\b[^.]{0,20}\bbold\b|\bunbold\b|\bnot\s+bold\b/i.test(
      normalized,
    );
  if (
    !unbold &&
    (/(?:make|set|turn|render)\s+(?:it\s+|this\s+|the\s+text\s+)?bold\b/i.test(
      normalized,
    ) ||
      /\bbold\s+(?:it|this|the\s+text)\b/i.test(normalized))
  ) {
    style.bold = true;
  } else if (unbold) {
    style.bold = false;
  }

  const unitalic =
    /\b(?:remove|drop|undo|without)\b[^.]{0,20}\bitalic\b|\bnon[- ]italic\b/i.test(
      normalized,
    );
  if (
    !unitalic &&
    (/(?:make|set|turn|render)\s+(?:it\s+|this\s+|the\s+text\s+)?italic\b/i.test(
      normalized,
    ) ||
      /\bitalic\s+(?:it|this|the\s+text)\b/i.test(normalized))
  ) {
    style.italic = true;
  } else if (unitalic) {
    style.italic = false;
  }

  const alignMatch =
    /\b(?:align|alignment)\s+(?:it\s+|this\s+|the\s+text\s+)?(left|center|centre|right)\b/i.exec(
      normalized,
    ) ??
    /\b(left|right|center|centre)[-\s]align(?:ed|ment|s)?\b/i.exec(normalized) ??
    /\b(cent(?:er|re)d)\b/i.exec(normalized) ??
    /\b(cent(?:er|re))\s+(?:it|this|the\s+(?:text|title|heading))\b/i.exec(normalized);
  if (alignMatch) {
    const word = alignMatch[1].toLowerCase();
    style.align =
      word === "left" ? "left" : word === "right" ? "right" : "center";
  }

  const COLOR_WORDS: Record<string, string> = {
    red: "#c62828",
    blue: "#1565c0",
    green: "#2e7d32",
    orange: "#e65100",
    purple: "#6a1b9a",
    pink: "#ad1457",
    brown: "#5d4037",
    black: "#111111",
    white: "#ffffff",
    gray: "#616161",
    grey: "#616161",
    navy: "#1a237e",
    teal: "#00796b",
    gold: "#b8860b",
  };
  const colorNames = Object.keys(COLOR_WORDS).join("|");
  const colorMatch =
    new RegExp(
      `\\b(?:make|set|change|turn|colour|color|recolour|recolor)\\b[^.]{0,40}?\\b(${colorNames})\\b`,
      "i",
    ).exec(normalized) ??
    new RegExp(`\\b(${colorNames})\\s+(?:text|font|colour|color|type)\\b`, "i").exec(
      normalized,
    );
  if (colorMatch) {
    style.color = COLOR_WORDS[colorMatch[1].toLowerCase()];
  }

  return Object.keys(style).length > 0 ? style : null;
}

const SIGNATURE_TITLE =
  /\b(?:manager|director|president|officer|owner|partner|attorney|lawyer|accountant|engineer|consultant|administrator|executive|chief|lead|senior|associate|assistant|clerk|representative|supervisor|coordinator|specialist|analyst|secretary|treasurer|chair|principal)\b/i;

const SIGNATURE_DATE_TOKEN =
  /\b(?:\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})\b/i;

type SignaturePart = "label" | "date" | "title" | "name" | "other";

function signaturePartOf(line: string): SignaturePart {
  const value = line.trim();
  if (!value) return "other";
  if (isSignatureLabel(value)) return "label";
  if (isDateLikeText(value)) return "date";
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length <= 7 && SIGNATURE_TITLE.test(value)) return "title";
  if (isNameLikeText(value)) return "name";
  return "other";
}

function signatureCandidateScore(
  block: AiBlockInput,
  index: number,
  total: number,
  scope: AiScope,
): number {
  let score = 0;
  if (block.signature) score += 42;
  else if (hasSignatureCue(block.text)) score += 24;
  if (hasScriptFont(block)) score += 14;
  // A bare label (“Signature:”) is not the signer, but a label carrying a
  // name is.
  if (isSignatureLabel(block.text) && !isNameLikeText(block.text)) score -= 70;
  else if (isNameLikeText(block.text)) score += 18;
  if (isDateLikeText(block.text)) score += 3;
  if (block.text.trim().length <= 70) score += 6;
  if (scope === "selection") score += 10;
  if (total > 1) score += (index / (total - 1)) * 4;
  return score;
}

function rankedSignatureCandidates(
  blocks: AiBlockInput[],
  scope: AiScope,
): AiBlockInput[] {
  return blocks
    .map((block, index) => ({
      block,
      index,
      score: signatureCandidateScore(block, index, blocks.length, scope),
    }))
    .filter(
      ({ block, score }) =>
        score >= 16 ||
        (scope === "selection" && blocks.length === 1 && block.text.trim().length > 0),
    )
    .sort((a, b) => b.score - a.score || b.index - a.index)
    .map(({ block }) => block);
}

function replaceSignatureSegment(
  text: string,
  value: string,
  kind: "name" | "title" | "date",
): string {
  const lines = text.split("\n");
  let replaced = false;
  const next = lines.map((line) => {
    if (replaced) return line;
    const labelled = /^(\s*(?:electronically\s+signed|digitally\s+signed|signed\s+by|signature|signer)\s*(?:by\s+)?[:\-]?\s+)(.+)$/i.exec(line);
    if (labelled) {
      replaced = true;
      return `${labelled[1]}${value}`;
    }
    const part = signaturePartOf(line);
    if (kind === "date" && SIGNATURE_DATE_TOKEN.test(line)) {
      replaced = true;
      return line.replace(SIGNATURE_DATE_TOKEN, value);
    }
    if (part === kind) {
      replaced = true;
      return value;
    }
    return line;
  });
  if (replaced) return next.join("\n");

  // A one-line signature block that is not a label is the signer line itself.
  if (lines.length === 1 && signaturePartOf(lines[0]) !== "label") {
    const onlyPart = signaturePartOf(lines[0]);
    if (kind === "name" && (onlyPart === "title" || onlyPart === "date")) return text;
    if (kind === "date" && !SIGNATURE_DATE_TOKEN.test(lines[0])) return text;
    if (kind === "title" && onlyPart === "name" && lines[0].trim().length > 0) {
      // A lone name has no title line to replace.
      return text;
    }
    return value;
  }

  // In a stacked name/title/date block, take the matching line even when it
  // was read imperfectly.
  const fallbackIndex = lines.findIndex((line) => {
    const part = signaturePartOf(line);
    if (part === "label") return false;
    if (kind === "name") return part !== "date" && part !== "title";
    if (kind === "title") return part === "title";
    return part === "date";
  });
  if (fallbackIndex < 0) return text;
  const copy = [...lines];
  copy[fallbackIndex] = value;
  return copy.join("\n");
}

function cleanSignatureValue(raw: string): string {
  let value = raw.replace(/[“”‘’`]/g, '"').trim();
  const quotedPair = /^"([^"]+)"\s+(?:with|to|for|into)\s+"([^"]*)"/i.exec(value);
  if (quotedPair) value = quotedPair[2].trim();
  else if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).trim();
  }
  value = value.replace(/^[\"']|[\"']$/g, "").replace(/\s+/g, " ").trim();
  value = value.replace(/[.,;]+$/, "").trim();
  return value;
}


/**
 * Reading-error repair for text read from a picture: digits misread as
 * look-alike letters in number, date and amount tokens ("2O25",
 * "12-595-1O48O1", "1,5OO"), and look-alike digits hiding inside words
 * ("Fl0rida", "SM1TH"). Conservative on purpose — a token only changes when
 * it already contains a real digit and reads as a number, or a digit sits
 * between letters — and every change lands as a proposal the person ticks.
 */
const READING_CUE =
  /\b(?:misread\w*|reading errors?|read automatically|text recognition|ocr errors?|optical character)\b/i;

const BASE_LOOKALIKE: Record<string, string> = { O: "0", o: "0", l: "1", I: "1" };
const WIDE_LOOKALIKE: Record<string, string> = { ...BASE_LOOKALIKE, S: "5", B: "8" };

function mapLookalikes(value: string, map: Record<string, string>): string {
  return value.replace(/[OolISB]/g, (ch) => map[ch] ?? ch);
}

function fixReadingCore(core: string): string {
  const digitCount = (core.match(/\d/g) ?? []).length;
  if (digitCount === 0) return core;
  // Dates with look-alike digits: O7/24/2025, 07-24-2O25.
  if (/^[0-9OolI]{1,4}([/-])[0-9OolI]{1,2}\1[0-9OolI]{2,4}$/.test(core)) {
    return mapLookalikes(core, BASE_LOOKALIKE);
  }
  // Amounts: grouped thousands or a decimal part carrying a look-alike.
  if (
    /^[0-9OolISB]{1,3}(,[0-9OolISB]{3})+(\.[0-9OolISB]{1,2})?$/.test(core) ||
    (/^\d{1,3}(,\d{3})*\.[0-9OolISB]+$/.test(core) && /[OolISB]/.test(core))
  ) {
    return mapLookalikes(core, WIDE_LOOKALIKE);
  }
  // Plain number tokens (separators ignored), half or more real digits.
  const alnum = core.replace(/[.,/-]/g, "");
  if (
    alnum.length >= 2 &&
    /^[0-9OolI]+$/.test(alnum) &&
    /[OolI]/.test(alnum) &&
    digitCount * 2 >= alnum.length
  ) {
    return mapLookalikes(core, BASE_LOOKALIKE);
  }
  // A year or number ending in a misread 5 or 8: 202S, 19B0 handled above.
  if (/^\d[0-9SB]{2,}$/.test(core)) return mapLookalikes(core, WIDE_LOOKALIKE);
  // A look-alike digit hiding inside a word, letters on both sides.
  if (
    /^[A-Za-z]+\d[A-Za-z0-9]*$/.test(core) &&
    (core.match(/[A-Za-z]/g) ?? []).length >= 3
  ) {
    return core.replace(/./g, (ch, index) => {
      const prev = core[index - 1] ?? "";
      const next = core[index + 1] ?? "";
      if (!/[A-Za-z]/.test(prev) || !/[A-Za-z]/.test(next)) return ch;
      if (ch === "0") return /[A-Z]/.test(prev) ? "O" : "o";
      if (ch === "1") return /[A-Z]/.test(prev) && /[A-Z]/.test(next) ? "I" : "l";
      if (ch === "5") return /[A-Z]/.test(prev) ? "S" : "s";
      if (ch === "8") return /[A-Z]/.test(prev) ? "B" : "b";
      return ch;
    });
  }
  return core;
}

function fixReadingToken(token: string): string {
  const lead = /^[^A-Za-z0-9$€£]*/.exec(token)?.[0] ?? "";
  const rest = token.slice(lead.length);
  const trail = /[^A-Za-z0-9%]*$/.exec(rest)?.[0] ?? "";
  let core = rest.slice(0, rest.length - trail.length);
  let prefix = "";
  if (/^[$€£]/.test(core)) {
    prefix = core.charAt(0);
    core = core.slice(1);
  }
  let suffix = "";
  if (core.endsWith("%")) {
    suffix = "%";
    core = core.slice(0, -1);
  }
  if (!core) return token;
  return `${lead}${prefix}${fixReadingCore(core)}${suffix}${trail}`;
}

function fixReadingText(text: string): string {
  const untangled = text
    .replace(/ﬀ/g, "ff")
    .replace(/ﬁ/g, "fi")
    .replace(/ﬂ/g, "fl")
    .replace(/\S+/g, fixReadingToken);
  return polishText(untangled);
}

/**
 * Plain questions about the document ("when does this expire?", "what font
 * is this set in?") answered by quoting the matching line — never by writing
 * an answer the text does not contain. Returns null when the instruction is
 * not a question, so the usual edit dispatch takes it. Because our AI is
 * proposal-first and deterministic locally, a quoted-line answer is the
 * honest assistant move: instant, private, and checkable at a glance.
 */
export function answerQuestion(
  instruction: string,
  blocks: AiBlockInput[],
  scope: AiScope,
): LocalResult | null {
  const text = instruction.trim();
  if (!text) return null;

  // Asked first, before the edit-verb exclusion below: “what font is this
  // set in?” contains “set”, but it is a question, not an edit.
  const usable0 = blocks.filter((block) => block.text.trim().length > 0);
  if (/\b(?:font|typeface)\b/i.test(text) && /\b(?:what|which|used)\b/i.test(text)) {
    const counts = new Map<string, number>();
    for (const block of usable0) {
      const face = block.font?.trim();
      if (face) counts.set(face, (counts.get(face) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top) {
      return { edits: [], message: `This text is mostly set in ${top[0]}.` };
    }
  }

  if (
    /\b(?:make|change|replace|fix|shorten|shorter|summari[sz]e|polish|proofread|reword|rewrite|turn|convert|add|remove|delete|set|update|merge|split|translate)\b/i.test(
      text,
    )
  ) {
    return null;
  }
  const startsQuestion =
    /^(?:what|when|who|whom|whose|where|which|how|why)\b/i.test(text);
  const asksToTell =
    /^(?:can you tell me|tell me|list|show me|find|search for)\b/i.test(text);
  if (!startsQuestion && !asksToTell && !/\?$/.test(text)) return null;

  const usable = blocks.filter((block) => block.text.trim().length > 0);
  if (usable.length === 0) return null;
  const where = scope === "selection" ? "this selection" : "the document";

  if (/how many words/i.test(text)) {
    const total = usable.reduce(
      (sum, block) => sum + block.text.split(/\s+/).filter(Boolean).length,
      0,
    );
    return {
      edits: [],
      message: `That is ${total} ${total === 1 ? "word" : "words"} in ${where}.`,
    };
  }
  if (/how many (?:paragraphs|blocks)\b/i.test(text)) {
    return {
      edits: [],
      message: `${where === "this selection" ? "This selection has" : "The document has"} ${usable.length} ${usable.length === 1 ? "paragraph" : "paragraphs"}.`,
    };
  }
  if (/how many lines\b/i.test(text)) {
    const total = usable.reduce(
      (sum, block) =>
        sum + block.text.split("\n").filter((line) => line.trim()).length,
      0,
    );
    return {
      edits: [],
      message: `${where === "this selection" ? "This selection has" : "The document has"} ${total} ${total === 1 ? "line" : "lines"} of text.`,
    };
  }
  if (/how many pages\b/i.test(text) && usable.every((block) => typeof block.pageIndex === "number")) {
    const count = new Set(usable.map((block) => block.pageIndex)).size;
    return {
      edits: [],
      message: `${where === "this selection" ? "This selection comes from" : "The document has"} ${count} ${count === 1 ? "page" : "pages"}.`,
    };
  }

  const keywords = wordsIn(text);
  const numbers = (text.match(/\d[\d,.]*\d|\d/g) ?? []).map((n) =>
    n.replace(/,/g, ""),
  );
  if (keywords.length === 0 && numbers.length === 0) return null;

  const wantsDate = /\b(?:when|deadline|expir\w*|effective|due)\b/i.test(text);
  const wantsAmount =
    /\b(?:how much|how many|amount|cost|price|total|fee|salary|rate)\b/i.test(text);
  const wantsWho = /\bwho\b/i.test(text);

  type Candidate = { sentence: string; block: AiBlockInput; score: number };
  const candidates: Candidate[] = [];
  for (const block of usable) {
    const sentences = splitSentences(block.text);
    const pool = sentences.length > 0 ? sentences : [block.text.trim()];
    for (const sentence of pool) {
      if (sentence.split(/\s+/).filter(Boolean).length < 3) continue;
      const lower = ` ${sentence
        .toLowerCase()
        .replace(/’/g, "'")
        .replace(/[^a-z0-9\s'-]/g, " ")} `;
      let score = 0;
      for (const keyword of [...keywords, ...numbers]) {
        if (lower.includes(` ${keyword} `) || lower.includes(` ${keyword}'s `)) {
          score += keyword.length >= 6 ? 2 : 1;
        } else if (keyword.length >= 5 && lower.includes(` ${keyword.slice(0, -2)}`)) {
          score += 1;
        }
      }
      if (score === 0) continue;
      if (wantsDate && findDateTokens(sentence).length > 0) score += 4;
      if (wantsAmount && /\d/.test(sentence)) score += 3;
      if (wantsWho && properNamesIn(sentence).length > 0) score += 3;
      candidates.push({ sentence, block, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  const clearWinner =
    best !== undefined &&
    (candidates.length === 1 || (candidates[1]?.score ?? 0) < best.score);
  if (!best || (best.score < 3 && !(clearWinner && best.score >= 2))) {
    return {
      edits: [],
      message:
        "I couldn't find that in the text here, so I won't guess. Try naming an exact word, a name, or a number from the passage.",
    };
  }
  const quote = (candidate: Candidate): string => {
    const clipped =
      candidate.sentence.length > 280
        ? `${candidate.sentence.slice(0, 280).trimEnd()}…`
        : candidate.sentence;
    const page =
      typeof candidate.block.pageIndex === "number"
        ? ` (page ${candidate.block.pageIndex + 1})`
        : "";
    return `“${clipped}”${page}`;
  };
  let message = `${scope === "selection" ? "This selection says" : "The document says"}: ${quote(best)}`;
  const second = candidates[1];
  if (second && second.score >= best.score - 1 && second.block.id !== best.block.id) {
    message += `\nAlso: ${quote(second)}`;
  }
  return { edits: [], message };
}

export function localAsk(
  instruction: string,
  blocks: AiBlockInput[],
  scope: AiScope,
): LocalResult {
  const usable = blocks.filter((block) => block.text.trim().length > 0);
  if (usable.length === 0) {
    return { edits: [], message: "There is no text in this selection to edit." };
  }

  const trimmedInstruction = instruction.trim();
  const constraints = parseAiConstraints(trimmedInstruction);
  const preserve = {
    numbers: constraints.preserveNumbers,
    names: constraints.preserveNames,
  };
  // A styling ask (“make it bold”) and a writing ask (“fix the grammar”) may
  // arrive in one breath, so styling is held here and merged into whichever
  // text edits the same instruction produces, instead of replacing them.
  const styleInstruction = parseStyleInstruction(trimmedInstruction);
  const perBlockStyle = new Map<string, Partial<BlockStyle>>();
  const styleNouns: string[] = [];

  const describeStyle = (style: Partial<BlockStyle>): string[] => {
    const parts: string[] = [];
    if (style.fontFamily) {
      parts.push(
        `the ${getFontLabel(style.fontFamily, style.fontName)} font`,
      );
    }
    if (typeof style.fontSize === "number") {
      parts.push(`${style.fontSize}pt type`);
    }
    if (style.bold === true) parts.push("bold");
    else if (style.bold === false) parts.push("unbolded");
    if (style.italic === true) parts.push("italic");
    else if (style.italic === false) parts.push("upright");
    if (style.align) {
      parts.push(
        style.align === "left"
          ? "left alignment"
          : style.align === "right"
            ? "right alignment"
            : "centred alignment",
      );
    }
    if (style.color) parts.push("a new text colour");
    return parts;
  };

  // “Bold the headings” styles only the heading-looking blocks.
  const headingBoldNegated =
    /\b(?:remove|drop|undo|without)\b[^.]{0,24}\bbold\b|\bunbold\b/i.test(
      trimmedInstruction,
    );
  const headingTarget =
    /\b(?:make|set)\s+(?:the\s+)?(headings?|headlines?|titles?)\s+bold\b/i.exec(
      trimmedInstruction,
    ) ??
    /\bbold\s+(?:the\s+)?(headings?|headlines?|titles?)\b/i.exec(
      trimmedInstruction,
    ) ??
    (headingBoldNegated
      ? /\b(?:headings?|headlines?|titles?)\b/i.exec(trimmedInstruction)
      : null);
  if (headingTarget) {
    const word = headingTarget[1].toLowerCase();
    let targets: AiBlockInput[] = [];
    if (word === "title") {
      const title = pickTitleBlock(usable);
      if (title) targets = [title];
    } else {
      const sized = usable.filter(
        (block) => typeof block.fontSize === "number" && (block.fontSize ?? 0) > 0,
      );
      const sizes = new Set(sized.map((block) => block.fontSize));
      if (sized.length > 0 && sizes.size > 1) {
        const largest = Math.max(...sized.map((block) => block.fontSize ?? 0));
        targets = sized.filter(
          (block) => (block.fontSize ?? 0) >= largest * 0.85,
        );
      } else if (usable.length > 0) {
        targets = [usable[0]];
      }
    }
    for (const block of targets) {
      perBlockStyle.set(block.id, { bold: !headingBoldNegated });
    }
    if (targets.length > 0) {
      styleNouns.push(headingBoldNegated ? "unbolded headings" : "bold headings");
    }
  }

  // Relative sizes: “make the font bigger”, “at least 14pt”.
  const atLeastMatch =
    /at least\s+(\d+(?:\.\d+)?)\s*(?:pt|points?)\b/i.exec(trimmedInstruction);
  const bigger =
    /\b(bigger|larger|increase|enlarge|grow)\b[^.]{0,24}\b(font|text|type|size|letters?)\b/i.test(
      trimmedInstruction,
    ) ||
    /\b(font|text|type|size)\b[^.]{0,16}\b(bigger|larger)\b/i.test(
      trimmedInstruction,
    );
  const smaller =
    /\b(smaller|decrease|reduce|shrink)\b[^.]{0,24}\b(font|text|type|size|letters?)\b/i.test(
      trimmedInstruction,
    ) ||
    /\b(font|text|type|size)\b[^.]{0,16}\b(smaller|lower)\b/i.test(
      trimmedInstruction,
    );
  if (atLeastMatch && !bigger && !smaller) {
    const minimum = Number(atLeastMatch[1]);
    if (Number.isFinite(minimum)) {
      for (const block of usable) {
        const current =
          typeof block.fontSize === "number" ? block.fontSize : minimum;
        perBlockStyle.set(block.id, {
          ...(perBlockStyle.get(block.id) ?? {}),
          fontSize: Math.max(current, minimum),
        });
      }
      styleNouns.push(`at least ${minimum}pt type`);
    }
  } else if (bigger || smaller) {
    const factor = bigger ? 1.2 : 0.85;
    for (const block of usable) {
      if (typeof block.fontSize !== "number" || block.fontSize <= 0) continue;
      perBlockStyle.set(block.id, {
        ...(perBlockStyle.get(block.id) ?? {}),
        fontSize: Math.round(block.fontSize * factor * 2) / 2,
      });
    }
    if ([...perBlockStyle.values()].some((style) => style.fontSize !== undefined)) {
      styleNouns.push(bigger ? "larger type" : "smaller type");
    }
  }

  // A signature ask names its own block: the signer’s name, title, or date
  // beside the signature label (flagged at import, and recognised here for
  // documents saved before that flag existed). Without this, “change the
  // signature to …” would happily rewrite the word in the label instead.
  if (/\b(?:signature|signer|signed\s+name)\b/i.test(trimmedInstruction)) {
    const signatureText = trimmedInstruction.replace(/[“”‘’]/g, '"');
    const candidates = rankedSignatureCandidates(usable, scope);
    const best = candidates[0] ?? null;

    const signatureStyle = (
      extraFont?: string,
    ): Partial<BlockStyle> | undefined => {
      const style: Partial<BlockStyle> = { ...(styleInstruction ?? {}) };
      const fontMatch =
        /(?:signature|signer)(?:'s)?\s+(?:font|typeface|style)\s+(?:to|as)?\s*"?([^"\n]+?)"?(?:\s+font)?$/i.exec(
          signatureText,
        ) ??
        /(?:font|typeface)\s+(?:of|for)\s+(?:the\s+)?(?:signature|signer)\s+(?:to|as)?\s*"?([^"\n]+?)"?(?:\s+font)?$/i.exec(
          signatureText,
        );
      const requestedFont =
        extraFont ??
        fontMatch?.[1]
          ?.replace(/\s+(?:font|typeface)$/i, "")
          .replace(/[.,;]+$/, "")
          .trim();
      if (requestedFont && !/^(?:size|weight)$/i.test(requestedFont)) {
        const resolved = resolveFontRequest(requestedFont);
        style.fontFamily = resolved.fontFamily;
        style.fontName = resolved.fontName;
      } else if (/\b(?:script|cursive|handwrit\w*)\b/i.test(signatureText)) {
        style.fontFamily = "great-vibes";
        style.fontName = "Great Vibes";
      }
      const pointMatch = /(\d+(?:\.\d+)?)\s*(?:pt|points?)\b/i.exec(signatureText);
      if (pointMatch && /\b(?:size|font|type|pt|points?)\b/i.test(signatureText)) {
        const size = Number(pointMatch[1]);
        if (Number.isFinite(size)) {
          style.fontSize = Math.min(200, Math.max(4, size));
        }
      } else if (
        best &&
        typeof best.fontSize === "number" &&
        best.fontSize > 0
      ) {
        // The generic bigger/smaller reading needs a font word beside it;
        // here the signature itself is the thing being sized.
        const signatureBigger =
          /\b(?:bigger|larger|increase|enlarge|grow)\b/i.test(signatureText);
        const signatureSmaller =
          /\b(?:smaller|decrease|reduce|shrink)\b/i.test(signatureText);
        if (signatureBigger) style.fontSize = Math.round(best.fontSize * 1.2 * 2) / 2;
        else if (signatureSmaller) style.fontSize = Math.round(best.fontSize * 0.85 * 2) / 2;
        else if (atLeastMatch) {
          const minimum = Number(atLeastMatch[1]);
          if (Number.isFinite(minimum)) {
            style.fontSize = Math.max(best.fontSize, minimum);
          }
        }
      }
      if (/\b(?:unbold|not\s+bold|remove\s+bold|without\s+bold)\b/i.test(signatureText)) {
        style.bold = false;
      } else if (
        /\bbold\b/i.test(signatureText) &&
        !/\b(?:tone|voice|words|phrasing)\b/i.test(signatureText)
      ) {
        style.bold = true;
      }
      if (/\b(?:unitalic|upright|not\s+italic|remove\s+italic)\b/i.test(signatureText)) {
        style.italic = false;
      } else if (/\bitalic\b/i.test(signatureText)) {
        style.italic = true;
      }
      return Object.keys(style).length > 0 ? style : undefined;
    };

    const noSignatureBlock = (action: string): LocalResult => {
      const labelOnly = usable.some((block) => isSignatureLabel(block.text));
      const hasSignerText = candidates.some(
        (block) => !isSignatureLabel(block.text),
      );
      return {
        edits: [],
        message:
          labelOnly && !hasSignerText
            ? "I found the signature label, but no signer name or signature text to change. Select the signer’s name or signature line, or ask for the whole document."
            : `I couldn’t find a signature block to ${action} in that scope. Select the signature or signer name, or switch to the whole document.`,
      };
    };

    if (
      /\b(?:remove|delete|clear|erase|drop)\s+(?:the\s+)?signature\b/i.test(
        signatureText,
      )
    ) {
      const plural = /\bsignatures\b/i.test(signatureText);
      const targets = plural
        ? candidates.filter((block) => !isSignatureLabel(block.text))
        : [best ?? candidates.find((block) => !isSignatureLabel(block.text))].filter(
            (block): block is AiBlockInput =>
              Boolean(block) && !isSignatureLabel(block!.text),
          );
      if (targets.length === 0) return noSignatureBlock("remove");
      return {
        edits: targets.map((block) => ({ blockId: block.id, text: "" })),
        message: `Removed the signature from ${countLabel(targets.length)}.`,
      };
    }

    const quotedSignature = parseQuoted(signatureText);
    if (quotedSignature.replace) {
      const from = quotedSignature.replace.from.toLowerCase();
      const pool = [
        ...candidates.filter((block) =>
          block.text.toLowerCase().includes(from),
        ),
        ...candidates,
      ].filter((block, index, all) => all.indexOf(block) === index);
      const edits = applyReplacement(pool, {
        kind: "replace",
        ...quotedSignature.replace,
      });
      if (edits.length > 0) {
        return {
          edits,
          message: `Replaced “${quotedSignature.replace.from}” with “${quotedSignature.replace.to}” in the signature in ${countLabel(edits.length)}.`,
        };
      }
    }
    if (quotedSignature.remove) {
      const phrase = quotedSignature.remove.toLowerCase();
      const pool = candidates.filter((block) =>
        block.text.toLowerCase().includes(phrase),
      );
      const edits = applyReplacement(pool, {
        kind: "remove",
        phrase: quotedSignature.remove,
      });
      if (edits.length > 0) {
        return {
          edits,
          message: `Removed “${quotedSignature.remove}” from the signature in ${countLabel(edits.length)}.`,
        };
      }
    }

    const titleMatch =
      /\b(?:change|set|replace|update|rename)\s+(?:the\s+)?(?:signer\s+title|signature\s+title|title\s+(?:under|below|on)\s+(?:the\s+)?signature)\s*(?:to|with|as|:)\s*(.+)$/i.exec(
        signatureText,
      );
    if (titleMatch) {
      const value = cleanSignatureValue(titleMatch[1]);
      if (!value) return { edits: [], message: "Tell me the new signer title." };
      const target = candidates.find(
        (block) => replaceSignatureSegment(block.text, value, "title") !== block.text,
      );
      if (!target) return noSignatureBlock("retitle");
      const edit: AiEdit = {
        blockId: target.id,
        text: replaceSignatureSegment(target.text, value, "title"),
      };
      const style = signatureStyle();
      if (style) edit.style = style;
      return {
        edits: [edit],
        message: `Changed the signer title to “${value}”.`,
      };
    }

    const dateMatch =
      /\b(?:change|set|replace|update)\s+(?:the\s+)?(?:signature\s+date|date\s+(?:under|below|on)\s+(?:the\s+)?signature)\s*(?:to|with|as|:)\s*(.+)$/i.exec(
        signatureText,
      );
    if (dateMatch) {
      const value = cleanSignatureValue(dateMatch[1]);
      if (!value) return { edits: [], message: "Tell me the new signature date." };
      const target = candidates.find(
        (block) => replaceSignatureSegment(block.text, value, "date") !== block.text,
      );
      if (!target) return noSignatureBlock("change");
      const edit: AiEdit = {
        blockId: target.id,
        text: replaceSignatureSegment(target.text, value, "date"),
      };
      const style = signatureStyle();
      if (style) edit.style = style;
      return {
        edits: [edit],
        message: `Changed the signature date to “${value}”.`,
      };
    }

    const namePatterns: RegExp[] = [
      /(?:change|set|replace|rename|update)\s+(?:the\s+)?(?:signature\s+name|signer\s+name|signed\s+name|signature|signer)\s*(?:to|with|as|:)\s*(.+)$/i,
      /(?:replace|change)\s+(?:the\s+)?name\s+(?:on|under|below)\s+(?:the\s+)?(?:signature|signer)\s*(?:to|with|as|:)?\s*(.+)$/i,
      /^signature\s*[:\-]\s*(.+)$/i,
      /\bsign\s+(?:it\s+)?as\s+(.+)$/i,
    ];
    let rawName: string | undefined;
    for (const pattern of namePatterns) {
      const match = pattern.exec(signatureText);
      if (match?.[1]) {
        rawName = match[1];
        break;
      }
    }
    if (rawName !== undefined) {
      let extraFont: string | undefined;
      const inFont = /^(.+?)\s+in\s+(.+?)\s+font$/i.exec(rawName.trim());
      if (inFont) {
        rawName = inFont[1];
        extraFont = inFont[2];
      }
      const value = cleanSignatureValue(rawName);
      if (!value) {
        return { edits: [], message: "Tell me the new signature name." };
      }
      const target = candidates.find(
        (block) => replaceSignatureSegment(block.text, value, "name") !== block.text,
      );
      if (!target) return noSignatureBlock("change");
      const edit: AiEdit = {
        blockId: target.id,
        text: replaceSignatureSegment(target.text, value, "name"),
      };
      const style = signatureStyle(extraFont);
      if (style) edit.style = style;
      return {
        edits: [edit],
        message: `Changed the signature to “${value}”.`,
      };
    }

    const styleCue =
      /\b(?:font|typeface|script|cursive|handwrit\w*|bold|italic|bigger|smaller|larger|enlarge|shrink|cent(?:er|re)|left|right|align\w*|colou?r|size)\b|\d+(?:\.\d+)?\s*(?:pt|points?)\b/i.test(
        signatureText,
      );
    if (styleCue) {
      if (!best) return noSignatureBlock("restyle");
      const style = signatureStyle();
      if (!style) return noSignatureBlock("restyle");
      return {
        edits: [{ blockId: best.id, style }],
        message: "Applied the requested styling to the signature.",
      };
    }

    if (
      best &&
      /\b(?:polish|grammar|proofread|fix|correct|clean\s*up|tidy|formal|friendly|simplif\w*|shorten|shorter|concise|confident)\b/i.test(
        signatureText,
      )
    ) {
      let next = best.text;
      if (/\bform(?:al|ally)\b/i.test(signatureText)) next = formalText(next);
      else if (/\bfriendly|warm\w*|casual\b/i.test(signatureText)) next = friendlyText(next);
      else if (/\bsimplif\w*|plain\s+(?:english|language)\b/i.test(signatureText)) {
        next = simplifyText(next);
      } else if (/\bconfident|assertive|direct\b/i.test(signatureText)) {
        next = confidentText(next);
      }
      if (/\b(?:shorten|shorter|concise|cut)\b/i.test(signatureText)) {
        next = tightenText(next, scope === "selection" ? 0.6 : 0.68, preserve);
      }
      next = polishText(next);
      if (next !== best.text) {
        return {
          edits: [{ blockId: best.id, text: next }],
          message: `Updated the signature in ${countLabel(1)}.`,
        };
      }
      return {
        edits: [],
        message: `The signature “${signatureLineValue(best.text)}” already matches that request, so nothing changed.`,
      };
    }

    return {
      edits: [],
      message:
        "Tell me how to change the signature — for example, “change the signature to a new name”, “make the signature cursive”, or “remove the signature”.",
    };
  }

  const hasAnyStyle =
    styleInstruction !== null ||
    perBlockStyle.size > 0 ||
    styleNouns.length > 0;

  const styleOnlyResult = (note?: string): LocalResult => {
    const edits: AiEdit[] = [];
    for (const block of usable) {
      const style: Partial<BlockStyle> = {
        ...(styleInstruction ?? {}),
        ...(perBlockStyle.get(block.id) ?? {}),
      };
      if (Object.keys(style).length > 0) {
        edits.push({ blockId: block.id, style });
      }
    }
    const parts = [
      ...describeStyle(styleInstruction ?? {}),
      ...styleNouns.filter(
        (noun) => !describeStyle(styleInstruction ?? {}).includes(noun),
      ),
    ];
    return {
      edits,
      message: `Applied ${listPhrase(
        parts.length > 0 ? parts : ["the requested styling"],
      )} to ${countLabel(edits.length)}.${note ? ` ${note}` : ""}`,
    };
  };

  const quoted = parseQuoted(trimmedInstruction);

  if (quoted.replace) {
    const edits = applyReplacement(usable, { kind: "replace", ...quoted.replace });
    return {
      edits,
      message:
        edits.length > 0
          ? `Replaced “${quoted.replace.from}” with “${quoted.replace.to}” in ${countLabel(edits.length)}.`
          : `I couldn’t find “${quoted.replace.from}” in the text you gave me.`,
    };
  }

  if (quoted.remove) {
    const edits = applyReplacement(usable, { kind: "remove", phrase: quoted.remove });
    return {
      edits,
      message:
        edits.length > 0
          ? `Removed “${quoted.remove}” from ${countLabel(edits.length)}.`
          : `I couldn’t find “${quoted.remove}” in the text you gave me.`,
    };
  }

  const clearBlocks = /(?:delete|remove|clear)\s+(?:all\s+)?(?:the\s+)?(?:paragraphs?|lines?|blocks?|text)\s+(?:that\s+)?(?:contain|containing|mention\w*|about|with)\s+(.+)$/i.exec(
    trimmedInstruction,
  );
  if (clearBlocks) {
    const needle = clearBlocks[1].replace(/^["']|["'.]+$/g, "").trim();
    if (needle) {
      const edits = collectEdits(usable, (block) =>
        block.text.toLowerCase().includes(needle.toLowerCase()) ? "" : null,
      );
      return {
        edits,
        message:
          edits.length > 0
            ? `Cleared ${countLabel(edits.length)} that mentioned “${needle}”.`
            : `Nothing in scope mentioned “${needle}”, so I left the page alone.`,
      };
    }
  }

  const titleInstruction = trimmedInstruction.replace(/[“”‘’]/g, '"');
  const titleMatch =
    /(?:change|set|make|rename)\s+(?:the\s+)?title\s+(?:to|as)\s+(.+)$/i.exec(
      titleInstruction,
    ) ??
    /^(?:title|headline|heading)\s*[:\-]\s*(.+)$/i.exec(titleInstruction) ??
    /^call it\s+(.+)$/i.exec(titleInstruction);
  if (titleMatch && /\btitle\b|^call it/i.test(titleInstruction)) {
    const title = titleMatch[1].replace(/^["']|["']$/g, "").trim();
    const block = pickTitleBlock(usable);
    if (!block) {
      return { edits: [], message: "I couldn’t find a title block to rename." };
    }
    if (!title) {
      return { edits: [], message: "Tell me what the new title should be." };
    }
    return {
      edits: [{ blockId: block.id, text: polishSegment(title) }],
      message: `Renamed the title to “${polishSegment(title)}”.`,
    };
  }

  // Date surgery comes before find-and-replace so that “change all dates
  // from 2025 to 2026” is read as re-yearing the dates, not as replacing a
  // phrase. Every date in scope is shifted/set/reformatted in its own
  // format; amounts and other numbers are untouched.
  const dateAction = parseDateInstruction(trimmedInstruction);
  if (dateAction) {
    const allTokens = usable.flatMap((block) => findDateTokens(block.text));
    if (allTokens.length === 0) {
      return {
        edits: [],
        message:
          "I couldn’t find any dates in that scope, so nothing changed. Select the statement or page with the dates, or switch to the whole document.",
      };
    }
    const order = inferNumericOrder(allTokens);
    const contextDate = latestFullDate(
      usable.map((block) => block.text),
      order,
    );
    const edits = collectEdits(usable, (block) => {
      const next = applyDateActionToText(
        block.text,
        dateAction,
        order,
        contextDate,
      );
      return next !== block.text ? next : null;
    });
    if (edits.length === 0) {
      return {
        edits: [],
        message:
          dateAction.kind === "setYear" && dateAction.fromYear !== undefined
            ? `None of the dates in scope were in ${dateAction.fromYear}, so I left them as they were.`
            : "Those dates already match that request, so nothing changed.",
      };
    }
    let phrase: string;
    if (dateAction.kind === "shift") {
      const amount = Math.abs(dateAction.amount);
      const unit = `${dateAction.unit}${amount === 1 ? "" : "s"}`;
      phrase = `Moved every date ${amount} ${unit} ${dateAction.amount < 0 ? "earlier" : "later"}`;
    } else if (dateAction.kind === "setYear") {
      phrase =
        dateAction.fromYear !== undefined
          ? `Updated dates from ${dateAction.fromYear} to ${dateAction.year}`
          : `Set every date’s year to ${dateAction.year}`;
    } else if (dateAction.kind === "setDate") {
      phrase = `Set every date to ${formatDateLong(dateAction.date)}`;
    } else {
      const label =
        dateAction.target === "iso"
          ? "ISO format (YYYY-MM-DD)"
          : dateAction.target === "us"
            ? "US format (MM/DD/YYYY)"
            : dateAction.target === "uk"
              ? "UK format (DD/MM/YYYY)"
              : "written-out dates (January 31, 2026)";
      phrase = `Converted every date to ${label}`;
    }
    return {
      edits,
      message: `${phrase} in ${countLabel(edits.length)}.`,
    };
  }

  // The same find-and-replace without the quotation marks: “replace Friday
  // with Monday”. Title and font asks are claimed by their own branches, and
  // vague targets (“replace this with formal”) are left to the tone asks.
  const plainReplace =
    /\b(?:replace|swap|change|turn)\s+(?:every\s+|all\s+)?(?:the\s+)?(?:word\s+|phrase\s+|text\s+)?(.+?)\s+(?:with|to|into|for)\s+(.+)$/i.exec(
      trimmedInstruction,
    );
  if (plainReplace) {
    const from = plainReplace[1]
      .trim()
      .replace(/^["']|["']$/g, "")
      .trim();
    const to = plainReplace[2]
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/\s*\.$/, "")
      .trim();
    const vague = /^(this|that|it|all|everything|the text|text)$/i.test(from);
    const guarded =
      !from ||
      !to ||
      from.length > 80 ||
      to.length > 120 ||
      vague ||
      /\b(title|headline|heading|font|typeface|size)\b/i.test(from) ||
      /^(formal|friendlier|friend?|shorter|bold|italic|bullet points?|a paragraph|numbered list)$/i.test(
        to,
      );
    if (!guarded) {
      const edits = applyReplacement(usable, { kind: "replace", from, to });
      return {
        edits,
        message:
          edits.length > 0
            ? `Replaced “${from}” with “${to}” in ${countLabel(edits.length)}.`
            : `I couldn’t find “${from}” in the text you gave me.`,
      };
    }
  }

  const plainRemove =
    /\b(?:remove|delete|drop|erase)\s+(?:all\s+)?(?:the\s+)?(?:word|phrase)\s+(.+)$/i.exec(
      trimmedInstruction,
    );
  if (plainRemove) {
    const phrase = plainRemove[1]
      .trim()
      .replace(/^["']|["'.]+$/g, "")
      .trim();
    if (phrase && phrase.length <= 120) {
      const edits = applyReplacement(usable, { kind: "remove", phrase });
      return {
        edits,
        message:
          edits.length > 0
            ? `Removed “${phrase}” from ${countLabel(edits.length)}.`
            : `I couldn’t find “${phrase}” in the text you gave me.`,
      };
    }
  }

  // “Write a headline for this”: the headline is drawn from the longest
  // paragraph and set in the title block (or the selected block itself).
  if (
    /\b(?:write|create|generate|come\s+up\s+with)\s+(?:a\s+)?(?:headline|title)\s+(?:for|about)\b/i.test(
      trimmedInstruction,
    ) ||
    /\bheadline\s+for\s+(?:this|it)\b/i.test(trimmedInstruction)
  ) {
    const source =
      [...usable].sort((a, b) => b.text.length - a.text.length)[0] ?? null;
    const target =
      scope === "selection" ? (usable[0] ?? null) : pickTitleBlock(usable);
    const headline = source ? makeHeadline(source.text) : null;
    if (!source || !target || !headline) {
      return {
        edits: [],
        message:
          "I couldn’t find enough text here to draw a headline from. Select a paragraph first.",
      };
    }
    if (headline === target.text) {
      return {
        edits: [],
        message: "That block already reads as the headline.",
      };
    }
    return {
      edits: [{ blockId: target.id, text: headline }],
      message: `Wrote the headline “${headline}”.`,
    };
  }

  // Reading-error repair: text read from a picture, checked for digits and
  // letters swapped by the reader. Runs locally, so a scanned file gets the
  // same check with or without a connected model.
  if (READING_CUE.test(trimmedInstruction)) {
    const found = collectEdits(usable, (block) => {
      const next = fixReadingText(block.text);
      return next !== block.text ? next : null;
    });
    const edits = styleInstruction
      ? found.map((edit) => ({
          ...edit,
          style: { ...(edit.style ?? {}), ...styleInstruction },
        }))
      : found;
    return {
      edits,
      message:
        edits.length > 0
          ? `I found likely reading errors in ${countLabel(edits.length)} — tick the highlighted changes you agree with before applying any of them.`
          : "I checked this reading for likely misreadings (digits read as letters and the like) and found none I could safely propose, so nothing changed.",
    };
  }

  if (/\btranslate\b|\btranslation\b/i.test(trimmedInstruction)) {
    if (hasAnyStyle) {
      return styleOnlyResult(
        "Translation itself needs AI drafting; connect an AI key on the server and ask again.",
      );
    }
    return {
      edits: [],
      message:
        "Translation needs AI drafting. Connect an AI key on the server and ask again — until then I can polish, shorten, simplify, and restructure the text here.",
    };
  }

  const wants = {
    polish:
      /\b(grammar|proofread(?:ing)?|polish(?:ed)?|typos?|spelling|punctuation|copy ?edit|correct|clean ?up|tidy|fix)\b/i.test(
        trimmedInstruction,
      ),
    formal: /\b(formal|professional|business|corporate|official)\b/i.test(trimmedInstruction),
    friendly: /\b(friendly|friendlier|warm|warmer|casual|conversational|approachable|less formal)\b/i.test(
      trimmedInstruction,
    ),
    confident:
      /\b(confident|assertive|decisive|direct|punchy|stronger|bolder)\b/i.test(
        trimmedInstruction,
      ) || /\bbold\s+(tone|voice|style)\b/i.test(trimmedInstruction),
    concise:
      /\b(concise|shorten|shorter|brief|tighten|tighter|trim|less wordy|condense|summari[sz]e|summary|too long|cut)\b/i.test(
        trimmedInstruction,
      ),
    simplify:
      /\b(simplif\w*|simpler|plain\s+(english|language)|easy\s+to\s+(read|understand)|less complex|jargon)\b/i.test(
        trimmedInstruction,
      ),
    bullets:
      /\b(bullets?|bullet(?:ed)?\s+points?|turn\s+(?:this|it|these)\s+into\s+(?:a\s+)?list|make\s+(?:a|it)\s+list)\b/i.test(
        trimmedInstruction,
      ),
    numbered:
      /\bnumbered\s+list\b|\bmake\s+(?:it|this|these)\s+(?:a\s+)?numbered\b|\bnumber\s+(?:every|each|the)\b/i.test(
        trimmedInstruction,
      ),
    paragraph:
      /\binto\s+(?:a\s+)?paragraph\b|\bas\s+(?:a\s+)?paragraph\b|\bremove\s+(?:the\s+)?bullets?\b|\bno\s+bullets?\b|\bde-?bullet\w*\b|\bjoin\s+(?:the\s+)?(?:bullets?|lines?)\b/i.test(
        trimmedInstruction,
      ),
    summarize:
      /\b(summar(?:y|ize|ise|ized|ised|izing|ising)|in a nutshell|tldr)\b/i.test(
        trimmedInstruction,
      ),
    titlecase:
      /\btitle\s*case\b|\bcapitali[sz]e\s+(?:every|each)\s+word\b/i.test(
        trimmedInstruction,
      ),
    sentencecase: /\bsentence\s*case\b/i.test(trimmedInstruction),
    limit:
      constraints.wordLimit !== undefined ||
      constraints.maxSentences !== undefined,
    uppercase: /\b(all\s+caps|uppercase|upper\s+case|capital\s+letters)\b/i.test(
      trimmedInstruction,
    ),
    lowercase: /\b(lowercase|lower\s+case)\b/i.test(trimmedInstruction),
    expand: /\b(expand|elaborate|longer|more detail|add detail|flesh\s+out|extend)\b/i.test(
      trimmedInstruction,
    ),
  };

  if (wants.expand && !wants.concise && !wants.formal && !wants.friendly) {
    if (hasAnyStyle) {
      return styleOnlyResult(
        "Adding new detail needs AI drafting; connect an AI key on the server and ask again.",
      );
    }
    return {
      edits: [],
      message:
        "Adding new detail needs AI drafting. Connect an AI key and ask again, or use Shorten, Simplify, or Polish here in local mode.",
    };
  }

  const hasTransform =
    wants.polish ||
    wants.formal ||
    wants.friendly ||
    wants.confident ||
    wants.concise ||
    wants.simplify ||
    wants.bullets ||
    wants.numbered ||
    wants.paragraph ||
    wants.summarize ||
    wants.titlecase ||
    wants.sentencecase ||
    wants.limit ||
    wants.uppercase ||
    wants.lowercase;

  if (!hasTransform) {
    if (hasAnyStyle) return styleOnlyResult();
    return {
      edits: [],
      message:
        "I can handle that in local mode when it maps to a clear edit. Try: “make it concise and formal”, “keep every number, just fix grammar”, “turn this into a numbered list”, “join the bullets into a paragraph”, “change the font to Georgia”, “make the font bigger”, “centre it”, “replace Friday with Monday”, or “change the title to …”. For freeform rewrites and translation, connect an AI key on the server.",
    };
  }

  let working = usable.map((block) => ({ ...block }));

  if (wants.concise || wants.summarize) {
    const ratio =
      constraints.ratio ??
      (wants.summarize
        ? 0.45
        : scope === "selection"
          ? 0.6
          : 0.68);
    working = working.map((block) => ({
      ...block,
      text: tightenText(block.text, ratio, preserve),
    }));
  }

  if (wants.formal) {
    working = working.map((block) => ({ ...block, text: formalText(block.text) }));
  } else if (wants.friendly) {
    working = working.map((block) => ({ ...block, text: friendlyText(block.text) }));
  }

  if (wants.confident) {
    working = working.map((block) => ({ ...block, text: confidentText(block.text) }));
  }

  if (wants.simplify) {
    working = working.map((block) => ({ ...block, text: simplifyText(block.text) }));
  }

  if (wants.paragraph) {
    working = working.map((block) =>
      block.text.includes("\n")
        ? { ...block, text: paragraphize(block.text) }
        : block,
    );
  } else if (wants.numbered || wants.bullets) {
    working = working.map((block) => {
      const requiresBody =
        scope === "document" &&
        ((block.text.match(/\S+/g) ?? []).length < 20 ||
          (typeof block.fontSize === "number" && block.fontSize > 15));
      if (requiresBody) return block;
      const next = bulletize(block.text, 2, wants.numbered);
      return next ? { ...block, text: next } : block;
    });
  }

  // Writing transforms always finish with a light copy edit so capitalisation
  // and spacing stay consistent after words are removed or replaced.
  working = working.map((block) => ({ ...block, text: polishText(block.text) }));

  // Explicit limits are hard ceilings, however the text got here.
  if (constraints.wordLimit !== undefined) {
    const limit = constraints.wordLimit;
    working = working.map((block) => ({
      ...block,
      text: limitToWords(block.text, limit),
    }));
  }
  if (constraints.maxSentences !== undefined) {
    const max = constraints.maxSentences;
    working = working.map((block) => ({
      ...block,
      text: limitToSentences(block.text, max),
    }));
  }

  // “Keep every number” is a promise: a rewrite that dropped one falls back
  // to a light copy edit of the original, which cannot lose anything.
  if (preserve.numbers || preserve.names) {
    working = working.map((block, index) => {
      const original = usable[index].text;
      const lostNumbers =
        preserve.numbers && missingNumbers(original, block.text).length > 0;
      const lowered = block.text.toLowerCase();
      const lostNames =
        preserve.names &&
        properNamesIn(original).some((name) => !lowered.includes(name));
      return lostNumbers || lostNames
        ? { ...block, text: polishText(original) }
        : block;
    });
  }

  // Casing goes last, so the copy edit above cannot undo it.
  if (wants.titlecase) {
    working = working.map((block) => ({
      ...block,
      text: mapLines(block.text, (content) => titleCaseText(content)),
    }));
  } else if (wants.sentencecase) {
    working = working.map((block) => ({
      ...block,
      text: polishText(block.text.toLowerCase()),
    }));
  } else if (wants.uppercase && !wants.lowercase) {
    working = working.map((block) => ({ ...block, text: block.text.toUpperCase() }));
  } else if (wants.lowercase && !wants.uppercase) {
    working = working.map((block) => ({ ...block, text: block.text.toLowerCase() }));
  }

  const edits: AiEdit[] = [];
  for (let index = 0; index < usable.length; index += 1) {
    const before = usable[index];
    const after = working[index];
    const style: Partial<BlockStyle> = {
      ...(styleInstruction ?? {}),
      ...(perBlockStyle.get(before.id) ?? {}),
    };
    const hasStyle = Object.keys(style).length > 0;
    const textChanged =
      after.text !== before.text && after.text.trim().length > 0;
    if (textChanged || (hasStyle && after.text.trim().length > 0)) {
      const edit: AiEdit = { blockId: before.id };
      if (textChanged) edit.text = after.text;
      if (hasStyle) edit.style = style;
      edits.push(edit);
    }
  }

  const nouns: string[] = [];
  if (wants.summarize) nouns.push("a summary");
  else if (wants.concise) nouns.push("tighter wording");
  if (wants.formal) nouns.push("a more formal tone");
  else if (wants.friendly) nouns.push("a friendlier tone");
  if (wants.confident) nouns.push("more direct phrasing");
  if (wants.simplify) nouns.push("plainer language");
  if (wants.paragraph) nouns.push("paragraph formatting");
  else if (wants.numbered) nouns.push("numbered formatting");
  else if (wants.bullets) nouns.push("bullet formatting");
  if (wants.limit) nouns.push("the requested length");
  if (wants.titlecase) nouns.push("title case");
  if (wants.sentencecase) nouns.push("sentence case");
  if (wants.uppercase && !wants.titlecase && !wants.sentencecase) {
    nouns.push("uppercase text");
  }
  if (wants.lowercase && !wants.titlecase && !wants.sentencecase) {
    nouns.push("lowercase text");
  }
  if (wants.polish && nouns.length === 0) nouns.push("a light copy edit");

  if (edits.length === 0) {
    if (wants.bullets || wants.numbered) {
      return {
        edits: [],
        message:
          "A list needs at least two points. Select a longer paragraph or add another sentence first.",
      };
    }
    return {
      edits: [],
      message: "No changes were needed — this text already matches that request.",
    };
  }

  const appliedNouns = [...nouns];
  if (edits.some((edit) => edit.style !== undefined)) {
    for (const noun of [
      ...describeStyle(styleInstruction ?? {}),
      ...styleNouns,
    ]) {
      if (!appliedNouns.includes(noun)) appliedNouns.push(noun);
    }
  }

  return {
    edits,
    message: `Applied ${listPhrase(
      appliedNouns.length > 0 ? appliedNouns : ["the requested edits"],
    )} to ${countLabel(edits.length)}.`,
  };
}
