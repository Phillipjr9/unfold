/**
 * The fine print in an instruction — “keep every number exactly as it is”,
 * “in under 50 words”, “a third shorter”. Both engines read the same parsed
 * constraints: the built-in engine shapes its edits around them, and the
 * connected model is given them explicitly and checked against them.
 */
export type AiConstraints = {
  preserveNumbers: boolean;
  preserveNames: boolean;
  wordLimit?: number;
  maxSentences?: number;
  /** Share of the original length to aim for, when the instruction asks for a cut. */
  ratio?: number;
  /** The instruction allows (or asks for) longer or newly written text. */
  allowExpand: boolean;
};

const SMALL_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

export function parseAiConstraints(instruction: string): AiConstraints {
  const text = instruction.toLowerCase();

  const preserveNumbers =
    /keep[^.]{0,60}\b(numbers?|figures?|dates?|amounts?|prices?|values?)\b/.test(text) ||
    /\b(numbers?|figures?|dates?|amounts?|prices?)\b[^.]{0,40}\b(unchanged|exactly|as[- ]is|the same|intact|verbatim)\b/.test(
      text,
    ) ||
    /\bpreserve\b[^.]{0,40}\b(numbers?|figures?|dates?|amounts?)\b/.test(text) ||
    /(?:don'?t|do not|never)\s+(?:change|alter|modify|touch|remove)\b[^.]{0,40}\b(numbers?|figures?|dates?|amounts?|prices?)\b/.test(
      text,
    );

  const preserveNames =
    /keep[^.]{0,60}\b(names?|proper\s+nouns?)\b/.test(text) ||
    /\bnames?\b[^.]{0,40}\b(unchanged|exactly|as[- ]is|the same|intact|verbatim)\b/.test(text) ||
    /\bpreserve\b[^.]{0,40}\b(names?|proper\s+nouns?)\b/.test(text) ||
    /(?:don'?t|do not|never)\s+(?:change|alter|modify|touch|remove)\b[^.]{0,40}\b(names?|proper\s+nouns?)\b/.test(
      text,
    );

  let wordLimit: number | undefined;
  const wordMatch =
    /(?:under|below|at most|no more than|max(?:imum)? of|within|keep (?:it )?to|limited to|in|to)\s*(\d{1,5})\s*words?\b/.exec(
      text,
    ) ?? /(\d{1,5})\s*words?\s*(?:or (?:less|fewer)|maximum|max|limit)\b/.exec(text);
  if (wordMatch) {
    const value = Number(wordMatch[1]);
    if (Number.isFinite(value) && value > 0) wordLimit = value;
  }

  let maxSentences: number | undefined;
  const sentenceMatch =
    /(?:under|below|at most|no more than|within|in|to|maximum of)\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\s+sentences?\b/.exec(
      text,
    );
  if (sentenceMatch) {
    const token = sentenceMatch[1];
    const value = SMALL_NUMBERS[token] ?? Number(token);
    if (Number.isFinite(value) && value > 0) maxSentences = value;
  }

  let ratio: number | undefined;
  const percent = /(\d{1,3})\s*%\s*(?:shorter|less|cut|reduction)\b/.exec(text);
  if (percent) {
    ratio = 1 - Number(percent[1]) / 100;
  } else if (
    /\bcut\s+(?:it\s+|this\s+)?in\s+half\b|\bhalf\s+(?:as\s+)?(?:long|the\s+length)\b|\bhalf\s+the\s+length\b/.test(
      text,
    )
  ) {
    ratio = 0.5;
  } else if (/\b(?:a\s+)?third\s+(?:shorter|less)\b|\bcut\s+by\s+a\s+third\b/.test(text)) {
    ratio = 0.67;
  } else if (/\bquarter\s+(?:shorter|less)\b/.test(text)) {
    ratio = 0.75;
  }
  if (ratio !== undefined) ratio = Math.min(0.95, Math.max(0.15, ratio));

  const allowExpand =
    /\b(expand|elaborate|longer|more detail|add detail|flesh\s+out|extend|lengthen|write|draft|compose|create|generate)\b/.test(
      text,
    );

  return { preserveNumbers, preserveNames, wordLimit, maxSentences, ratio, allowExpand };
}

export function wordCount(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}

function normaliseNumber(token: string): string {
  return token.toLowerCase().replace(/[$€£¥\s,]/g, "");
}

/** Every number, amount, percentage, and date in a piece of text, normalised. */
export function numbersIn(text: string): string[] {
  const found =
    text.match(
      /\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|[$€£¥]?\d[\d,]*(?:\.\d+)?%?/g,
    ) ?? [];
  return found.map(normaliseNumber);
}

/** Numbers present in the original but gone from the rewrite. */
export function missingNumbers(original: string, rewritten: string): string[] {
  const remaining = new Map<string, number>();
  for (const token of numbersIn(original)) {
    remaining.set(token, (remaining.get(token) ?? 0) + 1);
  }
  for (const token of numbersIn(rewritten)) {
    const count = remaining.get(token) ?? 0;
    if (count > 0) remaining.set(token, count - 1);
  }
  const missing: string[] = [];
  for (const [token, count] of remaining) {
    for (let index = 0; index < count; index += 1) missing.push(token);
  }
  return missing;
}

/** Sentence-ish segments, with list lines kept as units of their own. */
function segmentsOf(text: string): string[] {
  const found = text.match(/[^.!?\n]+(?:[.!?]+["'”’)\]]*)?\s*|\n+/g) ?? [text];
  return found.map((part) => part.trim()).filter(Boolean);
}

function truncateWords(segment: string, limit: number): string {
  const words = segment.split(/\s+/).filter(Boolean).slice(0, limit);
  const joined = words.join(" ");
  return /[.!?]$/.test(segment) && !/[.!?]$/.test(joined) ? `${joined}.` : joined;
}

/** Keep whole sentences (or list lines) until the word limit is reached. */
export function limitToWords(text: string, limit: number): string {
  if (limit <= 0 || wordCount(text) <= limit) return text;
  const segments = segmentsOf(text);
  if (segments.length === 0) return truncateWords(text, limit);
  const kept: string[] = [];
  let used = 0;
  for (const segment of segments) {
    const count = wordCount(segment);
    if (kept.length > 0 && used + count > limit) break;
    if (kept.length === 0 && count > limit) {
      kept.push(truncateWords(segment, limit));
      break;
    }
    kept.push(segment);
    used += count;
    if (used >= limit) break;
  }
  return kept.join(text.includes("\n") && kept.some((part) => part.startsWith("•") || /^\d+[.)]\s/.test(part)) ? "\n" : " ");
}

/** Keep only the first `max` sentences (or list lines). */
export function limitToSentences(text: string, max: number): string {
  if (max <= 0) return text;
  const segments = segmentsOf(text);
  if (segments.length <= max) return text;
  const kept = segments.slice(0, max);
  const listLike = kept.some(
    (part) => part.startsWith("•") || /^\d+[.)]\s/.test(part),
  );
  return kept.join(listLike ? "\n" : " ");
}
