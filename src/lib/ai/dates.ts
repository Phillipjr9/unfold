/**
 * Date surgery for statements and other documents: find every date in a
 * block of text — ISO, numeric (either order), written out, month-and-year —
 * and shift it, re-year it, set it, or reformat it, keeping each date's own
 * format unless the instruction asks for a new one. Amounts and other
 * numbers that merely look date-ish are left alone.
 */

export type DateParts = { year: number; month: number; day: number };

export type DateAction =
  | { kind: "shift"; amount: number; unit: "day" | "month" | "year" }
  | { kind: "setYear"; year: number; fromYear?: number }
  | { kind: "setDate"; date: DateParts }
  | { kind: "format"; target: "iso" | "us" | "uk" | "written" };

export type NumericOrder = "MDY" | "DMY";

export type DateToken = {
  start: number;
  end: number;
  raw: string;
  kind:
    | "iso"
    | "numeric"
    | "writtenMDY"
    | "writtenDMY"
    | "monthYear";
  /** Written/month-year dates carry their month directly. */
  month?: number;
  /** Written dates carry their day directly. */
  day?: number;
  year?: number;
  /** Numeric dates whose component order is not yet known. */
  numA?: number;
  numB?: number;
  /** The order a numeric date proves by having a component over 12. */
  orderHint?: NumericOrder;
  separator?: string;
  /** Widths of the numeric components as written (1 = unpadded). */
  w1?: number;
  w2?: number;
  w3?: number;
  twoDigitYear?: boolean;
  monthStyle?: "full" | "abbrev";
  monthHasPeriod?: boolean;
  monthWord?: string;
  hasComma?: boolean;
  hasOrdinal?: boolean;
  hasYear: boolean;
};

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const MONTH_LOOKUP = new Map<string, number>();
MONTH_NAMES.forEach((name, index) => {
  MONTH_LOOKUP.set(name.toLowerCase(), index + 1);
});
for (const [abbrev, month] of [
  ["jan", 1],
  ["feb", 2],
  ["mar", 3],
  ["apr", 4],
  ["may", 5],
  ["jun", 6],
  ["jul", 7],
  ["aug", 8],
  ["sep", 9],
  ["sept", 9],
  ["oct", 10],
  ["nov", 11],
  ["dec", 12],
] as Array<[string, number]>) {
  MONTH_LOOKUP.set(abbrev, month);
}

const MONTH_PATTERN =
  "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)";

function monthFromWord(word: string): number | undefined {
  return MONTH_LOOKUP.get(word.toLowerCase().replace(/\.$/, ""));
}

function isAbbrevMonth(word: string): boolean {
  return word.length <= 5 && !MONTH_NAMES.includes(word);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isValidParts(year: number, month: number, day: number): boolean {
  return (
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month)
  );
}

function expandYear(value: number, digits: number): number {
  if (digits === 4) return value;
  return value <= 68 ? 2000 + value : 1900 + value;
}

type Candidate = DateToken & { priority: number };

function writtenDetails(word: string, hasPeriod: boolean) {
  return {
    month: monthFromWord(word),
    monthStyle: (isAbbrevMonth(word) ? "abbrev" : "full") as
      | "full"
      | "abbrev",
    monthHasPeriod: hasPeriod,
    monthWord: word.toLowerCase(),
  };
}

function collectCandidates(text: string): Candidate[] {
  const candidates: Candidate[] = [];

  const pushWritten = (
    match: RegExpExecArray,
    kind: "writtenMDY" | "writtenDMY",
    monthWord: string,
    monthPeriod: boolean,
    dayText: string,
    ordinal: string | undefined,
    comma: string | undefined,
    yearText: string | undefined,
  ) => {
    const details = writtenDetails(monthWord, monthPeriod);
    const month = details.month;
    const day = Number(dayText);
    if (month === undefined || !Number.isFinite(day)) return;
    const year = yearText !== undefined ? Number(yearText) : undefined;
    if (year !== undefined && !isValidParts(year, month, day)) return;
    if (year === undefined && (day < 1 || day > daysInMonth(2000, month))) return;
    candidates.push({
      start: match.index,
      end: match.index + match[0].length,
      raw: match[0],
      kind,
      month,
      day,
      year,
      monthStyle: details.monthStyle,
      monthHasPeriod: details.monthHasPeriod,
      monthWord: details.monthWord,
      hasComma: comma === ",",
      hasOrdinal: Boolean(ordinal),
      hasYear: year !== undefined,
      priority: year !== undefined ? 0 : 3,
    });
  };

  // January 31, 2026 / Jan. 31 2026 / January 31st, 2026
  const mdyFull =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)(\.)?\s+(\d{1,2})(st|nd|rd|th)?\s*(,)?\s+(\d{4})\b/gi;
  for (const match of text.matchAll(mdyFull)) {
    pushWritten(match, "writtenMDY", match[1], Boolean(match[2]), match[3], match[4], match[5], match[6]);
  }
  // 31 January 2026 / 14th Feb. 2025
  const dmyFull =
    /\b(\d{1,2})(st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)(\.)?\s*(,)?\s*(\d{4})\b/gi;
  for (const match of text.matchAll(dmyFull)) {
    pushWritten(match, "writtenDMY", match[3], Boolean(match[4]), match[1], match[2], match[5], match[6]);
  }
  // January 31 / 31 January (no year)
  const mdyBare =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)(\.)?\s+(\d{1,2})(st|nd|rd|th)?\b(?!\s*,?\s*\d{4})/gi;
  for (const match of text.matchAll(mdyBare)) {
    pushWritten(match, "writtenMDY", match[1], Boolean(match[2]), match[3], match[4], undefined, undefined);
  }
  const dmyBare =
    /\b(\d{1,2})(st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)(\.)?\b(?!\s*,?\s*\d{4})/gi;
  for (const match of text.matchAll(dmyBare)) {
    pushWritten(match, "writtenDMY", match[3], Boolean(match[4]), match[1], match[2], undefined, undefined);
  }
  // January 2025
  const monthYearWritten =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)(\.)?\s+(\d{4})\b/gi;
  for (const match of text.matchAll(monthYearWritten)) {
    const details = writtenDetails(match[1], Boolean(match[2]));
    if (details.month === undefined) continue;
    candidates.push({
      start: match.index,
      end: match.index + match[0].length,
      raw: match[0],
      kind: "monthYear",
      month: details.month,
      year: Number(match[3]),
      monthStyle: details.monthStyle,
      monthHasPeriod: details.monthHasPeriod,
      monthWord: details.monthWord,
      hasYear: true,
      priority: 4,
    });
  }

  // 2025-01-31 / 2025/01/31
  const iso = /\b(\d{4})([-/.])(\d{1,2})\2(\d{1,2})\b/g;
  for (const match of text.matchAll(iso)) {
    const year = Number(match[1]);
    const month = Number(match[3]);
    const day = Number(match[4]);
    if (!isValidParts(year, month, day)) continue;
    candidates.push({
      start: match.index,
      end: match.index + match[0].length,
      raw: match[0],
      kind: "iso",
      month,
      day,
      year,
      separator: match[2],
      w1: match[1].length,
      w2: match[3].length,
      w3: match[4].length,
      hasYear: true,
      priority: 1,
    });
  }

  // 01/31/2025 or 31/01/25, order to be settled by the components
  const numeric = /\b(\d{1,2})\s*([/\-.])\s*(\d{1,2})\2\s*(\d{4}|\d{2})\b/g;
  for (const match of text.matchAll(numeric)) {
    const a = Number(match[1]);
    const b = Number(match[3]);
    if (a < 1 || a > 31 || b < 1 || b > 31) continue;
    if (a <= 12 && b <= 12) {
      // Ambiguous here; the day-in-month check happens once order is known.
    } else if (a > 12 && b > 12) {
      continue;
    }
    candidates.push({
      start: match.index,
      end: match.index + match[0].length,
      raw: match[0],
      kind: "numeric",
      numA: a,
      numB: b,
      year: expandYear(Number(match[4]), match[4].length),
      separator: match[2],
      w1: match[1].length,
      w2: match[3].length,
      w3: match[4].length,
      twoDigitYear: match[4].length === 2,
      orderHint: a > 12 ? "DMY" : b > 12 ? "MDY" : undefined,
      hasYear: true,
      priority: 2,
    });
  }

  // 01/2025
  const monthYearNumeric = /\b(\d{1,2})\/(\d{4})\b/g;
  for (const match of text.matchAll(monthYearNumeric)) {
    const month = Number(match[1]);
    if (month < 1 || month > 12) continue;
    candidates.push({
      start: match.index,
      end: match.index + match[0].length,
      raw: match[0],
      kind: "monthYear",
      month,
      year: Number(match[2]),
      separator: "/",
      w1: match[1].length,
      w2: match[2].length,
      hasYear: true,
      priority: 5,
    });
  }

  return candidates;
}

/** Every date in the text, best matches first where patterns overlap. */
export function findDateTokens(text: string): DateToken[] {
  const candidates = collectCandidates(text).sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return b.end - a.end - (a.end - b.end);
  });
  const accepted: DateToken[] = [];
  let lastEnd = -1;
  for (const candidate of candidates) {
    if (candidate.start < lastEnd) continue;
    accepted.push(candidate);
    lastEnd = candidate.end;
  }
  return accepted.sort((a, b) => a.start - b.start);
}

/** The numeric order (month-first or day-first) the dates themselves prove. */
export function inferNumericOrder(tokens: DateToken[]): NumericOrder {
  let sawDmy = false;
  let sawMdy = false;
  for (const token of tokens) {
    if (token.orderHint === "DMY") sawDmy = true;
    if (token.orderHint === "MDY") sawMdy = true;
  }
  if (sawDmy && !sawMdy) return "DMY";
  return "MDY";
}

/** Remove date tokens, leaving the rest — for checking amounts survived. */
export function stripDates(text: string): string {
  const tokens = findDateTokens(text);
  if (tokens.length === 0) return text;
  let result = text;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    result = `${result.slice(0, token.start)} ${result.slice(token.end)}`;
  }
  return result;
}

function resolveToken(
  token: DateToken,
  order: NumericOrder,
): (Partial<DateParts> & { month: number }) | null {
  if (token.kind === "numeric") {
    if (token.numA === undefined || token.numB === undefined || token.year === undefined) {
      return null;
    }
    const monthFirst =
      token.orderHint !== undefined ? token.orderHint === "MDY" : order === "MDY";
    const month = monthFirst ? token.numA : token.numB;
    const day = monthFirst ? token.numB : token.numA;
    if (!isValidParts(token.year, month, day)) return null;
    return { year: token.year, month, day };
  }
  if (token.month === undefined) return null;
  if (token.day !== undefined) {
    const year = token.year ?? 2000;
    if (!isValidParts(year, token.month, token.day)) return null;
    return { year: token.year, month: token.month, day: token.day };
  }
  return { year: token.year, month: token.month };
}

function pad(value: number, width: number | undefined): string {
  return String(value).padStart(width ?? 0, "0");
}

function ordinalSuffix(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  switch (day % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

function monthNameFor(token: DateToken, month: number): string {
  if (token.monthStyle === "abbrev") {
    const base =
      month === 9 && token.monthWord?.startsWith("sept")
        ? "Sept"
        : MONTH_NAMES[month - 1].slice(0, 3);
    return token.monthHasPeriod ? `${base}.` : base;
  }
  return MONTH_NAMES[month - 1];
}

function renderPreserving(
  token: DateToken,
  parts: Partial<DateParts> & { month: number },
  order: NumericOrder,
): string {
  const yearText = (width?: number) => {
    if (parts.year === undefined) return "";
    if (token.twoDigitYear) return pad(parts.year % 100, 2);
    return pad(parts.year, width ?? 4);
  };
  switch (token.kind) {
    case "iso":
      return `${yearText(token.w1)}${token.separator ?? "-"}${pad(parts.month, token.w2)}${token.separator ?? "-"}${pad(parts.day ?? 1, token.w3)}`;
    case "numeric": {
      const monthFirst =
        token.orderHint !== undefined ? token.orderHint === "MDY" : order === "MDY";
      const first = monthFirst ? parts.month : (parts.day ?? 1);
      const second = monthFirst ? (parts.day ?? 1) : parts.month;
      return `${pad(first, token.w1)}${token.separator ?? "/"}${pad(second, token.w2)}${token.separator ?? "/"}${yearText(token.w3)}`;
    }
    case "monthYear": {
      if (token.separator) {
        return `${pad(parts.month, token.w1)}${token.separator}${yearText(token.w2)}`;
      }
      return `${monthNameFor(token, parts.month)} ${yearText()}`;
    }
    case "writtenMDY": {
      const day = `${parts.day ?? 1}${token.hasOrdinal ? ordinalSuffix(parts.day ?? 1) : ""}`;
      const head = `${monthNameFor(token, parts.month)} ${day}`;
      if (parts.year === undefined) return head;
      return `${head}${token.hasComma ? ", " : " "}${yearText()}`;
    }
    case "writtenDMY": {
      const day = `${parts.day ?? 1}${token.hasOrdinal ? ordinalSuffix(parts.day ?? 1) : ""}`;
      const head = `${day} ${monthNameFor(token, parts.month)}`;
      if (parts.year === undefined) return head;
      return `${head}${token.hasComma ? ", " : " "}${yearText()}`;
    }
  }
}

function renderFormatted(
  parts: DateParts,
  target: "iso" | "us" | "uk" | "written",
): string {
  switch (target) {
    case "iso":
      return `${pad(parts.year, 4)}-${pad(parts.month, 2)}-${pad(parts.day, 2)}`;
    case "us":
      return `${pad(parts.month, 2)}/${pad(parts.day, 2)}/${pad(parts.year, 4)}`;
    case "uk":
      return `${pad(parts.day, 2)}/${pad(parts.month, 2)}/${pad(parts.year, 4)}`;
    case "written":
      return `${MONTH_NAMES[parts.month - 1]} ${parts.day}, ${parts.year}`;
  }
}

function addToParts(
  parts: DateParts,
  amount: number,
  unit: "day" | "month" | "year",
): DateParts {
  if (unit === "day") {
    const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
    date.setUTCDate(date.getUTCDate() + amount);
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
    };
  }
  if (unit === "month") {
    const total = parts.year * 12 + (parts.month - 1) + amount;
    const year = Math.floor(total / 12);
    const month = (total % 12) + 1;
    return { year, month, day: Math.min(parts.day, daysInMonth(year, month)) };
  }
  const year = parts.year + amount;
  return {
    year,
    month: parts.month,
    day: Math.min(parts.day, daysInMonth(year, parts.month)),
  };
}

export function formatDateLong(parts: DateParts): string {
  return `${MONTH_NAMES[parts.month - 1]} ${parts.day}, ${parts.year}`;
}

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/**
 * The latest fully-dated date across a set of texts — the calendar anchor a
 * yearless date ("8 January") is placed against for weekday purposes.
 */
export function latestFullDate(
  texts: string[],
  order?: NumericOrder,
): DateParts | undefined {
  const tokens = texts.flatMap((text) => findDateTokens(text));
  const resolvedOrder = order ?? inferNumericOrder(tokens);
  let best: DateParts | undefined;
  for (const token of tokens) {
    const parts = resolveToken(token, resolvedOrder);
    if (!parts || parts.year === undefined || parts.day === undefined) continue;
    const candidate: DateParts = {
      year: parts.year,
      month: parts.month,
      day: parts.day,
    };
    if (
      !best ||
      Date.UTC(candidate.year, candidate.month - 1, candidate.day) >
        Date.UTC(best.year, best.month - 1, best.day)
    ) {
      best = candidate;
    }
  }
  return best;
}

/**
 * Apply one date action to a piece of text, preserving formats.
 * `contextDate` (the latest fully-dated date in the document) only anchors
 * yearless dates such as “8 January” when a weekday name needs checking.
 */
export function applyDateActionToText(
  text: string,
  action: DateAction,
  globalOrder?: NumericOrder,
  contextDate?: DateParts,
): string {
  const tokens = findDateTokens(text);
  if (tokens.length === 0) return text;
  const order = globalOrder ?? inferNumericOrder(tokens);
  let result = text;

  const fullParts = tokens.map((token) => {
    const parts = resolveToken(token, order);
    return parts && parts.year !== undefined && parts.day !== undefined
      ? ({ year: parts.year, month: parts.month, day: parts.day } as DateParts)
      : null;
  });

  // The year a yearless date most plausibly belongs to: just after the
  // nearest fully-dated neighbour in the same text, else just after the
  // document's latest full date (rolling into next year past its month).
  const assumedYearFor = (index: number): number | undefined => {
    const token = tokens[index];
    const month = token.month ?? 1;
    const day = token.day ?? 1;
    for (let before = index - 1; before >= 0; before -= 1) {
      const anchor = fullParts[before];
      if (!anchor) continue;
      const rollsOver =
        month < anchor.month || (month === anchor.month && day < anchor.day);
      return rollsOver ? anchor.year + 1 : anchor.year;
    }
    for (let after = index + 1; after < tokens.length; after += 1) {
      const anchor = fullParts[after];
      if (!anchor) continue;
      const rollsBack =
        month > anchor.month || (month === anchor.month && day > anchor.day);
      return rollsBack ? anchor.year - 1 : anchor.year;
    }
    if (contextDate) {
      const rollsOver =
        month < contextDate.month ||
        (month === contextDate.month && day < contextDate.day);
      return rollsOver ? contextDate.year + 1 : contextDate.year;
    }
    return undefined;
  };

  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    const parts = resolveToken(token, order);
    if (!parts) continue;
    let next: Partial<DateParts> & { month: number };
    let rendered: string;
    /** The calendar date the weekday beside this one should be checked against. */
    let weekdayParts: DateParts | undefined;
    /** For yearless dates: the original weekday must match this before we touch it. */
    let weekdayGuardName: string | undefined;

    if (action.kind === "shift") {
      if (token.kind === "monthYear") {
        const base: DateParts = { year: parts.year ?? 2000, month: parts.month, day: 1 };
        const shifted = addToParts(base, action.amount, action.unit);
        next = { year: shifted.year, month: shifted.month };
      } else if (parts.year === undefined) {
        if (action.unit === "year") continue;
        const assumedYear = assumedYearFor(index);
        const shifted = addToParts(
          {
            year: assumedYear ?? 2000,
            month: parts.month,
            day: parts.day ?? 1,
          },
          action.amount,
          action.unit,
        );
        next = { month: shifted.month, day: shifted.day };
        weekdayParts = shifted;
        if (assumedYear !== undefined) {
          weekdayGuardName =
            WEEKDAY_NAMES[
              new Date(
                Date.UTC(assumedYear, parts.month - 1, parts.day ?? 1),
              ).getUTCDay()
            ];
        }
      } else {
        const shifted = addToParts(
          { year: parts.year, month: parts.month, day: parts.day ?? 1 },
          action.amount,
          action.unit,
        );
        next = shifted;
        weekdayParts = shifted;
      }
      rendered = renderPreserving(token, next, order);
    } else if (action.kind === "setYear") {
      if (parts.year === undefined) continue;
      if (action.fromYear !== undefined && parts.year !== action.fromYear) continue;
      next = { ...parts, year: action.year };
      weekdayParts =
        next.year !== undefined && next.day !== undefined
          ? { year: next.year, month: next.month, day: next.day }
          : undefined;
      rendered = renderPreserving(token, next, order);
    } else if (action.kind === "setDate") {
      next = { ...action.date };
      weekdayParts = action.date;
      rendered = renderPreserving(token, next, order);
    } else {
      if (parts.year === undefined || parts.day === undefined) continue;
      next = parts;
      weekdayParts = { year: parts.year, month: parts.month, day: parts.day };
      rendered = renderFormatted(
        { year: parts.year, month: parts.month, day: parts.day },
        action.target,
      );
    }

    if (rendered !== token.raw) {
      // A weekday name sitting right before the date (“Due Friday,
      // January 31”) moves with it, so the two never disagree. For a
      // yearless date the weekday is only touched when it already matches
      // the calendar under the assumed year — proof the assumption is right.
      let replaceFrom = token.start;
      let replacement = rendered;
      if (weekdayParts) {
        const before = result.slice(Math.max(0, token.start - 32), token.start);
        const weekday =
          /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s*,?\s*$/i.exec(
            before,
          );
        if (
          weekday &&
          (weekdayGuardName === undefined ||
            weekdayGuardName.toLowerCase() === weekday[1].toLowerCase())
        ) {
          const actual =
            WEEKDAY_NAMES[
              new Date(
                Date.UTC(
                  weekdayParts.year,
                  weekdayParts.month - 1,
                  weekdayParts.day,
                ),
              ).getUTCDay()
            ];
          const written = weekday[1];
          const restyled =
            written === written.toUpperCase()
              ? actual.toUpperCase()
              : written.charAt(0) === written.charAt(0).toUpperCase()
                ? actual
                : actual.toLowerCase();
          if (restyled.toLowerCase() !== written.toLowerCase()) {
            replaceFrom = token.start - (before.length - weekday.index);
            const between = result.slice(
              replaceFrom + written.length,
              token.start,
            );
            replacement = `${restyled}${between}${rendered}`;
          }
        }
      }
      result = `${result.slice(0, replaceFrom)}${replacement}${result.slice(token.end)}`;
    }
  }
  return result;
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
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
  eleven: 11,
  twelve: 12,
};

function shiftDirection(
  text: string,
  amountStart: number,
  amountEnd: number,
): number {
  const positive = /\b(later|forward|forwards|ahead|after|next|upcoming)\b/i;
  const negative = /\b(earlier|sooner|back|backwards|backward|before|behind|ago)\b/i;
  const after = text.slice(amountEnd, amountEnd + 18);
  const afterPositive = positive.exec(after);
  const afterNegative = negative.exec(after);
  if (afterPositive && afterNegative) {
    return afterPositive.index < afterNegative.index ? 1 : -1;
  }
  if (afterPositive) return 1;
  if (afterNegative) return -1;
  const before = text.slice(Math.max(0, amountStart - 28), amountStart);
  const beforePositive = positive.exec(before);
  const beforeNegative = negative.exec(before);
  if (beforePositive && beforeNegative) {
    return beforePositive.index > beforeNegative.index ? 1 : -1;
  }
  if (beforeNegative) return -1;
  if (beforePositive) return 1;
  if (/\bbring\s+forward\b/i.test(text)) return 1;
  if (/\bset\s+back\b|\bput\s+back\b/i.test(text)) return -1;
  return 1;
}

/**
 * Read a date instruction — “shift every date 30 days later”, “change all
 * dates from 2025 to 2026”, “convert the dates to ISO format” — or return
 * null when the instruction is not about changing dates.
 */
export function parseDateInstruction(instruction: string): DateAction | null {
  const text = instruction;
  const lower = text.toLowerCase();
  const mentionsDate = /\bdates?\b/.test(lower) || /\byears?\b/.test(lower);

  // Reformatting: “convert all dates to ISO format”, “UK format (DD/MM/YYYY)”.
  let formatTarget: DateAction & { kind: "format" } | null = null;
  if (/\biso(?:\s*8601)?\b/.test(lower) || /yyyy[-/]mm[-/]dd/.test(lower)) {
    formatTarget = { kind: "format", target: "iso" };
  } else if (
    /dd[-/]mm[-/]yyyy/.test(lower) ||
    /\bday\s*[/\-.]\s*month\s*[/\-.]\s*year\b/.test(lower) ||
    /\b(uk|british|european)\b[^.]{0,32}\b(format|dates?)\b/.test(lower) ||
    /\bto\s+(uk|british)\b[^.]{0,16}\bformat\b/.test(lower)
  ) {
    formatTarget = { kind: "format", target: "uk" };
  } else if (
    /mm[-/]dd[-/]yyyy/.test(lower) ||
    /\bmonth\s*[/\-.]\s*day\s*[/\-.]\s*year\b/.test(lower) ||
    /\b(us|american|u\.s\.)\b[^.]{0,32}\b(format|dates?)\b/.test(lower) ||
    /\bto\s+(us|american)\b[^.]{0,16}\bformat\b/.test(lower)
  ) {
    formatTarget = { kind: "format", target: "us" };
  } else if (/\b(written\s+out|in\s+words|spell(?:ed)?\s+out|long\s+format)\b/.test(lower)) {
    formatTarget = { kind: "format", target: "written" };
  }
  if (
    formatTarget &&
    (mentionsDate ||
      /\b(convert|change|update|reformat|put)\b/.test(lower) ||
      /\bformat\b/.test(lower))
  ) {
    return formatTarget;
  }

  // “Set every date to today.”
  if (
    mentionsDate &&
    (/\bto\s+today\b/.test(lower) ||
      /\btoday'?s\s+date\b/.test(lower) ||
      /\bcurrent\s+date\b/.test(lower))
  ) {
    const now = new Date();
    return {
      kind: "setDate",
      date: { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() },
    };
  }

  // Shifting: “30 days later”, “back one month”, “next year”.
  if (mentionsDate) {
    const amountMatch =
      /(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a|an)\s+(days?|weeks?|months?|years?)\b/i.exec(
        text,
      );
    const relativeMatch =
      /\b(next|last|coming)\s+(week|month|year)\b/i.exec(text);
    const shiftVerb =
      /\b(shift|move|push|advance|delay|bring|change|add|subtract|set\s+back|put\s+back|later|earlier|forward|back)\b/i.test(
        text,
      );
    if (amountMatch && shiftVerb) {
      const rawAmount = amountMatch[1].toLowerCase();
      let amount = NUMBER_WORDS[rawAmount] ?? Number(rawAmount);
      const unitWord = amountMatch[2].toLowerCase();
      let unit: "day" | "month" | "year" = "day";
      if (unitWord.startsWith("week")) amount *= 7;
      else if (unitWord.startsWith("month")) unit = "month";
      else if (unitWord.startsWith("year")) unit = "year";
      if (Number.isFinite(amount) && amount > 0) {
        const direction = shiftDirection(
          text,
          amountMatch.index,
          amountMatch.index + amountMatch[0].length,
        );
        return { kind: "shift", amount: direction * amount, unit };
      }
    } else if (relativeMatch && shiftVerb) {
      const unitWord = relativeMatch[2].toLowerCase();
      const unit = unitWord === "month" ? "month" : unitWord === "year" ? "year" : "day";
      const amount = unit === "day" ? 7 : 1;
      const direction = relativeMatch[1].toLowerCase() === "last" ? -1 : 1;
      return { kind: "shift", amount: direction * amount, unit };
    }
  }

  // “Set every date to March 1, 2026.” (but not a from…to… range)
  if (mentionsDate && /\b(set|change|update|make|move|put)\b/i.test(text)) {
    const verbIndex = /\b(set|change|update|make|move|put)\b/i.exec(text)?.index ?? -1;
    const remainder = text.slice(verbIndex);
    const toMatch = /\b(to|on|as)\b/i.exec(remainder);
    if (toMatch) {
      const afterTo = remainder.slice(toMatch.index + toMatch[0].length);
      const fromInRemainder = /\bfrom\b/i.exec(remainder)?.index ?? -1;
      const isRange =
        fromInRemainder >= 0 &&
        fromInRemainder < toMatch.index &&
        findDateTokens(remainder.slice(fromInRemainder)).length >= 2;
      if (!isRange) {
        const candidates = findDateTokens(afterTo)
          .map((token) => resolveToken(token, inferNumericOrder(findDateTokens(afterTo))))
          .filter(
            (parts): parts is DateParts =>
              parts?.year !== undefined && parts?.day !== undefined,
          );
        const first = candidates[0];
        if (first) {
          return {
            kind: "setDate",
            date: { year: first.year, month: first.month, day: first.day },
          };
        }
      }
    }
  }

  // Re-yearing: “change all dates from 2025 to 2026”, “set the year to 2026”.
  if (mentionsDate) {
    const fromTo =
      /from\s+((?:19|20)\d{2})\s+(?:to|into)\s+((?:19|20)\d{2})/i.exec(text);
    if (fromTo) {
      return {
        kind: "setYear",
        fromYear: Number(fromTo[1]),
        year: Number(fromTo[2]),
      };
    }
    const toYear =
      /(?:dates?|years?)\b[^.]{0,40}?\bto\s+((?:19|20)\d{2})\b/i.exec(text) ??
      /\bto\s+((?:19|20)\d{2})\b[^.]{0,28}?\bdates?\b/i.exec(text) ??
      /(?:dates?|years?)\b[^.]{0,28}?\bin\s+((?:19|20)\d{2})\b/i.exec(text);
    if (toYear) {
      return { kind: "setYear", year: Number(toYear[1]) };
    }
  }

  return null;
}
