import type { PageState, TextBlock } from "@/lib/types";

/**
 * Which blocks belong to a signature area — the label, the signer’s name,
 * and the short title/date/company lines that sit with them. The flag is
 * only a hint for the AI passes: it says “when the instruction talks about
 * the signature, this is the block it means”, whatever kind of file the
 * page came from (a PDF’s own text, a scanned page, or a picture).
 */

const SCRIPT_FONT =
  /(?:script|cursive|handwrit|great[- ]?vibes|dancing[- ]?script|alex[- ]?brush|allura|satisfy|caveat|pacifico|lobster|cookie|bradley|segoe)/i;

const SIGNATURE_CUE =
  /\b(?:signature|signer|signed\s+by|electronically\s+signed|digitally\s+signed|sign\s+here)\b|\/s\//i;

const LABEL_ONLY =
  /^(?:signature|signed|signer|sign\s+here|signed\s+by|electronically\s+signed|digitally\s+signed)(?:\s*(?:by|:|-))?\s*$/i;

const LABEL_PREFIX =
  /^\s*((?:electronically\s+signed|digitally\s+signed|signed\s+by|signature|signer)\s*(?:by\s+)?)[:\-]?\s+(.+)$/i;

const DATE_LIKE =
  /\b(?:\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})\b/i;

export function isSignatureLabel(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (LABEL_ONLY.test(trimmed)) return true;
  // “Signature: Alex Morgan” is a label carrying its name.
  return LABEL_PREFIX.test(trimmed) && trimmed.length <= 90;
}

export function hasSignatureCue(text: string): boolean {
  return SIGNATURE_CUE.test(text) || /_{3,}/.test(text);
}

/** The part of a line after a signature label, when the label carries one. */
export function signatureLineValue(text: string): string {
  const match = LABEL_PREFIX.exec(text.trim());
  return match ? match[2].trim() : text.trim();
}

export function isDateLikeText(text: string): boolean {
  return DATE_LIKE.test(text) && text.trim().length <= 40;
}

/**
 * Whether a short piece of text reads as a name (or a short heading that
 * could be the signer’s printed name) rather than a sentence.
 */
export function isNameLikeText(text: string): boolean {
  const value = signatureLineValue(text).trim();
  if (!value || isSignatureLabel(value)) return false;
  if (value.length > 64) return false;
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 6) return false;
  const letters = value.match(/[\p{L}]/gu)?.length ?? 0;
  const digits = value.match(/\d/gu)?.length ?? 0;
  if (letters < 3 || digits > 2) return false;
  if (isDateLikeText(value)) return false;
  if (/[.!?]$/.test(value) && words.length > 3) return false;
  if (words.length > 4 && /\b(?:the|and|or|to|for|with|please|thank|years)\b/i.test(value)) {
    return false;
  }
  return true;
}

export function hasScriptFont(block: {
  fontFamily?: string;
  fontName?: string;
  docFont?: string;
  candidates?: string[];
  font?: string;
}): boolean {
  const haystack = [
    block.fontFamily,
    block.fontName,
    block.docFont,
    block.font,
    ...(block.candidates ?? []),
  ]
    .filter(Boolean)
    .join(" ");
  return SCRIPT_FONT.test(haystack);
}

const overlapsX = (a: TextBlock, b: TextBlock) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));

const alignedWith = (a: TextBlock, b: TextBlock) => {
  const tolerance = Math.max(28, a.fontSize * 2.5, b.fontSize * 2.5);
  return (
    overlapsX(a, b) > Math.min(a.width, b.width) * 0.2 ||
    Math.abs(a.x - b.x) <= tolerance ||
    Math.abs(a.x + a.width - (b.x + b.width)) <= tolerance
  );
};

const nearVertically = (candidate: TextBlock, anchor: TextBlock, reach = 6) => {
  const size = Math.max(candidate.fontSize, anchor.fontSize, 1);
  const limit = Math.max(72, size * reach);
  const below = candidate.y - (anchor.y + anchor.height);
  const above = anchor.y - (candidate.y + candidate.height);
  return (
    (below >= -size * 0.6 && below <= limit) ||
    (above >= -size * 0.6 && above <= limit)
  );
};

const sameRow = (a: TextBlock, b: TextBlock) => {
  const overlap =
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return overlap > Math.min(a.height, b.height) * 0.4;
};

const shortLine = (block: TextBlock) => {
  const words = block.text.trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 8 && block.text.trim().length <= 90;
};

/** The ids of one page’s signature-area blocks. */
export function signatureBlockIds(page: PageState): Set<string> {
  const ids = new Set<string>();
  const blocks = page.blocks.filter((block) => block.text.trim().length > 0);
  if (blocks.length === 0) return ids;

  const labels = blocks.filter(
    (block) => isSignatureLabel(block.text) || (hasSignatureCue(block.text) && shortLine(block)),
  );
  for (const label of labels) ids.add(label.id);

  for (const block of blocks) {
    if (ids.has(block.id)) continue;
    // A block that names its signer outright: “Signed by Alex Morgan”.
    if (hasSignatureCue(block.text) && block.text.trim().length <= 160) {
      ids.add(block.id);
      continue;
    }
    // A script-set name in the lower part of the page is a signature even
    // without a label beside it.
    if (
      hasScriptFont(block) &&
      isNameLikeText(block.text) &&
      block.y > page.height * 0.4
    ) {
      ids.add(block.id);
      continue;
    }
    // The printed name beside a signature label: under it, over it, or on
    // its row.
    if (
      isNameLikeText(block.text) ||
      (shortLine(block) && !isSignatureLabel(block.text))
    ) {
      const besideLabel = labels.some(
        (label) =>
          alignedWith(block, label) &&
          (nearVertically(block, label) || sameRow(block, label)),
      );
      if (besideLabel && (isNameLikeText(block.text) || shortLine(block))) {
        ids.add(block.id);
      }
    }
  }

  // The short lines that sit directly under the signer’s name — title,
  // company, date — belong to the same signature area.
  const anchors = blocks.filter((block) => ids.has(block.id) && !isSignatureLabel(block.text));
  for (const block of blocks) {
    if (ids.has(block.id) || !shortLine(block)) continue;
    const underName = anchors.some(
      (anchor) =>
        block.y >= anchor.y &&
        alignedWith(block, anchor) &&
        nearVertically(block, anchor, 3),
    );
    if (underName) ids.add(block.id);
  }

  return ids;
}

/** Flag every signature-area block on these pages (in place). */
export function markSignatureBlocks(pages: PageState[]): PageState[] {
  for (const page of pages) {
    const ids = signatureBlockIds(page);
    if (ids.size === 0) continue;
    for (const block of page.blocks) {
      if (ids.has(block.id)) block.signature = true;
    }
  }
  return pages;
}
