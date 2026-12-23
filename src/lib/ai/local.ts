import { getFontLabel, resolveFontRequest } from "@/lib/format";
import type {
  AiBlockInput,
  AiEdit,
  AiScope,
  BlockStyle,
} from "@/lib/types";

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

function summarizeSegment(segment: string, ratio: number): string | null {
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
    if (/\d/.test(sentence)) score += 1;
    if (words.length < 4) score -= 2;
    return { sentence, score, index };
  });

  const chosen = new Set<number>([0]);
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

function tightenText(text: string, ratio: number): string {
  return mapLines(text, (content) => {
    let value = polishSegment(content);
    value = applyMaps(value, CONCISE_MAPS);
    value = value.replace(
      /\b(?:really|very|quite|basically|actually|simply|literally)\b\s*/gi,
      "",
    );
    value = polishSegment(value);
    const summary = summarizeSegment(value, ratio);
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

function bulletize(text: string, minimumSentences: number): string | null {
  const sentences = splitSentences(text);
  if (sentences.length < minimumSentences) return null;
  const items = sentences
    .map((sentence) => sentence.replace(/^[•▪◦‣·●○]\s*/, "").trim())
    .filter(Boolean);
  if (items.length < minimumSentences) return null;
  return items.map((item) => `• ${item}`).join("\n");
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

  if (/\bmake\s+(?:it\s+)?bold\b|\bset\s+bold\b|\bbold\b/i.test(normalized)) {
    style.bold = true;
  }
  if (/\bmake\s+(?:it\s+)?italic\b|\bset\s+italic\b|\bitalic\b/i.test(normalized)) {
    style.italic = true;
  }

  return Object.keys(style).length > 0 ? style : null;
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
  const styleInstruction = parseStyleInstruction(trimmedInstruction);
  if (styleInstruction) {
    const edits: AiEdit[] = usable.map((block) => ({
      blockId: block.id,
      style: { ...styleInstruction },
    }));
    const fontLabel = styleInstruction.fontFamily
      ? getFontLabel(styleInstruction.fontFamily, styleInstruction.fontName)
      : null;
    const parts: string[] = [];
    if (fontLabel) parts.push(`the ${fontLabel} font`);
    if (typeof styleInstruction.fontSize === "number") {
      parts.push(`${styleInstruction.fontSize}pt type`);
    }
    if (styleInstruction.bold) parts.push("bold");
    if (styleInstruction.italic) parts.push("italic");
    return {
      edits,
      message: `Applied ${listPhrase(parts)} to ${countLabel(edits.length)}.`,
    };
  }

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

  if (/\btranslate\b|\btranslation\b/i.test(trimmedInstruction)) {
    return {
      edits: [],
      message:
        "Translation needs a language model. Connect an AI provider key on the server and ask again — until then I can polish, shorten, simplify, and restructure the text here.",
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
    confident: /\b(confident|assertive|decisive|direct|bold|punchy|stronger)\b/i.test(
      trimmedInstruction,
    ),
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
    uppercase: /\b(all\s+caps|uppercase|upper\s+case|capital\s+letters)\b/i.test(
      trimmedInstruction,
    ),
    lowercase: /\b(lowercase|lower\s+case)\b/i.test(trimmedInstruction),
    expand: /\b(expand|elaborate|longer|more detail|add detail|flesh\s+out|extend)\b/i.test(
      trimmedInstruction,
    ),
  };

  if (wants.expand && !wants.concise && !wants.formal && !wants.friendly) {
    return {
      edits: [],
      message:
        "Adding new detail needs a language model. Connect an AI provider key and ask again, or use Shorten, Simplify, or Polish here in local mode.",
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
    wants.uppercase ||
    wants.lowercase;

  if (!hasTransform) {
    return {
      edits: [],
      message:
        "I can handle that in local mode when it maps to a clear edit. Try: “make it more concise”, “use a professional tone”, “fix grammar”, “turn this into bullets”, “change the font to Georgia”, “change the title to …”, or “replace ‘old’ with ‘new’”. For freeform rewrites and translation, connect an AI provider key on the server.",
    };
  }

  let working = usable.map((block) => ({ ...block }));

  if (wants.uppercase && !wants.lowercase) {
    working = working.map((block) => ({ ...block, text: block.text.toUpperCase() }));
  } else if (wants.lowercase && !wants.uppercase) {
    working = working.map((block) => ({ ...block, text: block.text.toLowerCase() }));
  }

  if (wants.concise) {
    working = working.map((block) => ({
      ...block,
      text: tightenText(block.text, scope === "selection" ? 0.6 : 0.68),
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

  if (wants.bullets) {
    working = working.map((block) => {
      const minimum = scope === "selection" ? 2 : 2;
      const requiresBody =
        scope === "document" &&
        ((block.text.match(/\S+/g) ?? []).length < 20 ||
          (typeof block.fontSize === "number" && block.fontSize > 15));
      if (requiresBody) return block;
      const next = bulletize(block.text, minimum);
      return next ? { ...block, text: next } : block;
    });
  }

  // Writing transforms always finish with a light copy edit so capitalisation
  // and spacing stay consistent after words are removed or replaced.
  working = working.map((block) => ({ ...block, text: polishText(block.text) }));

  const edits: AiEdit[] = [];
  for (let index = 0; index < usable.length; index += 1) {
    const before = usable[index];
    const after = working[index];
    if (after.text !== before.text && after.text.trim().length > 0) {
      edits.push({ blockId: before.id, text: after.text });
    }
  }

  const nouns: string[] = [];
  if (wants.concise) nouns.push("tighter wording");
  if (wants.formal) nouns.push("a more formal tone");
  else if (wants.friendly) nouns.push("a friendlier tone");
  if (wants.confident) nouns.push("more direct phrasing");
  if (wants.simplify) nouns.push("plainer language");
  if (wants.bullets) nouns.push("bullet formatting");
  if (wants.uppercase) nouns.push("uppercase text");
  if (wants.lowercase) nouns.push("lowercase text");
  if (wants.polish && nouns.length === 0) nouns.push("a light copy edit");

  if (edits.length === 0) {
    if (wants.bullets) {
      return {
        edits: [],
        message:
          "A bullet list needs at least two points. Select a longer paragraph or add another sentence first.",
      };
    }
    return {
      edits: [],
      message: "No changes were needed — this text already matches that request.",
    };
  }

  return {
    edits,
    message: `Applied ${listPhrase(nouns)} to ${countLabel(edits.length)}.`,
  };
}
