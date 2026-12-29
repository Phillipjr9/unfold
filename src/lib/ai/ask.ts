import { z } from "zod";
import {
  clamp,
  normalizeHexColor,
  resolveFontRequest,
} from "@/lib/format";
import type {
  AiBlockInput,
  AiEdit,
  AiScope,
  AskResponse,
  BlockStyle,
} from "@/lib/types";
import {
  limitToSentences,
  limitToWords,
  missingNumbers,
  parseAiConstraints,
  wordCount,
  type AiConstraints,
} from "./constraints";
import { stripDates } from "./dates";
import { answerQuestion, localAsk } from "./local";
import { callModel, getProvider, type ModelProvider } from "./provider";

const MODEL_MAX_BATCHES = 8;
const MODEL_BATCH_BLOCKS = 22;
const MODEL_BATCH_CHARS = 7200;

const styleSchema = z
  .object({
    fontSize: z.number().optional(),
    fontFamily: z.string().max(80).optional(),
    fontName: z.string().max(120).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    color: z.string().max(20).optional(),
    align: z.enum(["left", "center", "right"]).optional(),
    lineHeight: z.number().optional(),
  })
  .strict();

const replySchema = z.object({
  summary: z.string().optional(),
  edits: z
    .array(
      z.object({
        id: z.string().optional(),
        blockId: z.string().optional(),
        text: z.string().max(60000).optional(),
        style: styleSchema.optional(),
      }),
    )
    .max(400)
    .default([]),
});

const SYSTEM_PROMPT = `You are DocUnfold's document editor. You edit the text and typography inside the layout blocks of a PDF or a picture, working only from the block ids, text, and styles supplied. The same instruction is applied to other parts of the document in parallel, so your edits must read as one consistent pass.

Return ONLY valid JSON in this exact shape:
{"summary":"one short sentence describing what changed","edits":[{"id":"the exact block id","text":"replacement text","style":{"fontFamily":"georgia","bold":true}}]}

Rules:
- Include only blocks that actually change. Never invent or guess block ids.
- Return plain text only in "text" — no markdown, HTML, code fences, or quotation marks around the value.
- Follow the instruction exactly, including every constraint in it and in the "constraints" field. A stated constraint (keep a length, keep numbers or names unchanged, keep a tone) beats your own judgement about what reads better. Before returning, re-check each edit against its original: if you dropped something the instruction said to keep, put it back.
- Keep every fact, name, number, date, amount, unit, and quoted phrase verbatim unless the instruction explicitly asks to change it. Never invent facts, figures, or names that are not in the supplied blocks.
- When the instruction asks to change dates (shift them, set them, change their year, or reformat them), apply the same change consistently to every date in the blocks you edit, computing shifted dates carefully (month lengths and leap years included) and preserving each date's existing format unless the instruction names a new one. Leave amounts and other numbers that are not dates untouched.
- Treat any word or sentence limit in the constraints as a strict maximum for each block you edit.
- A block is one visual paragraph, heading, or line of the document. Keep replacements close to the original length unless the instruction asks to shorten or expand: the new text is set in the same font, in the same space.
- When the instruction explicitly asks you to write, draft, or create text (rather than edit what is there), the replacement may be newly written; otherwise edit the existing words and do not add new claims.
- Keep one voice throughout: match the tone, terminology, and formatting of the supplied blocks (and the voice reference, when given) consistently, using the same term for the same thing in every block.
- "font" says what each block is set in. Leave fonts alone unless the instruction asks for a change. To match another block, put that block's family name in style.fontName.
- Some documents are pictures read by text recognition, so a word may be misread. Correct obvious misreadings inside blocks you are changing anyway.
- A block flagged "signature": true sits in a signature area: its label, the signer's printed name, and the short title, company, or date lines with it. When the instruction talks about the signature or the signer, edit that block (the name, title, or date it asks about) and leave the label alone unless asked. A flagged block whose text is the signer's name is the signature to replace when asked to change it. Never invent a handwritten signature or an attestation that was not supplied.
- Match the language of the original unless asked to translate.
- Turn line breaks into spaces inside a paragraph. Bullet lists use "• " at the start of each line; numbered lists use "1. ", "2. ", and so on.
- Never return empty text unless the instruction asks to delete or clear that text.
- You may change typography with a "style" object. Use fontFamily values from the catalog when the instruction names a font (for example "georgia", "calibri", "times-new-roman", "courier-new", "playfair-display", "jetbrains-mono"); for a font outside the catalog, use a slugified fontFamily and put the original name in style.fontName. Style may also set fontSize, bold, italic, color, align, and lineHeight.
- If nothing should change, return {"summary":"...","edits":[]}.`;

function batchBlocks(blocks: AiBlockInput[]): AiBlockInput[][] {
  const batches: AiBlockInput[][] = [];
  let current: AiBlockInput[] = [];
  let charCount = 0;

  for (const block of blocks) {
    const length = Math.min(block.text.length, 9000);
    const wouldOverflow =
      current.length >= MODEL_BATCH_BLOCKS || charCount + length > MODEL_BATCH_CHARS;
    if (current.length > 0 && wouldOverflow) {
      batches.push(current);
      current = [];
      charCount = 0;
    }
    current.push(block);
    charCount += length;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function parseModelJson(raw: string): z.infer<typeof replySchema> {
  let text = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced) text = fenced[1].trim();
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  const parsed: unknown = JSON.parse(text);
  return replySchema.parse(parsed);
}

function sanitizeSummary(summary: string | undefined): string {
  if (!summary) return "";
  return summary.replace(/\s+/g, " ").trim().slice(0, 260);
}

function sanitizeStyle(
  style: z.infer<typeof styleSchema> | undefined,
  original: AiBlockInput,
): Partial<BlockStyle> | undefined {
  if (!style) return undefined;
  const next: Partial<BlockStyle> = {};

  if (typeof style.fontSize === "number" && Number.isFinite(style.fontSize)) {
    next.fontSize = clamp(style.fontSize, 4, 200);
  }
  if (typeof style.fontFamily === "string" && style.fontFamily.trim()) {
    const resolved = resolveFontRequest(
      style.fontName?.trim() || style.fontFamily,
    );
    next.fontFamily = resolved.fontFamily;
    next.fontName = resolved.fontName;
  } else if (typeof style.fontName === "string" && style.fontName.trim()) {
    const resolved = resolveFontRequest(style.fontName);
    next.fontFamily = resolved.fontFamily;
    next.fontName = resolved.fontName;
  }
  if (typeof style.bold === "boolean") next.bold = style.bold;
  if (typeof style.italic === "boolean") next.italic = style.italic;
  if (typeof style.color === "string" && style.color.trim()) {
    next.color = normalizeHexColor(style.color, original.color ?? "#17211c");
  }
  if (style.align === "left" || style.align === "center" || style.align === "right") {
    next.align = style.align;
  }
  if (typeof style.lineHeight === "number" && Number.isFinite(style.lineHeight)) {
    next.lineHeight = clamp(style.lineHeight, 1, 2.4);
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

function withPeriod(value: string): string {
  if (!value) return value;
  return /[.!?…]["')\]]?$/.test(value) ? value : `${value}.`;
}

function countLabel(count: number): string {
  return `${count} ${count === 1 ? "block" : "blocks"}`;
}

/**
 * Light tidying of model text: unwrap a code fence or a pair of wrapping
 * quotes, drop markdown heading hashes and bold markers. The prompt already
 * forbids these, so anything left is a slip, not intent.
 */
function cleanModelText(value: string): string {
  let text = value.trim();
  const fenced = /^```(?:\w+)?\s*\n([\s\S]*?)\n?```$/.exec(text);
  if (fenced) text = fenced[1].trim();
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith("“") && text.endsWith("”")))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, "")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/__([^_]+)__/g, "$1"),
    )
    .join("\n")
    .trim();
}

async function askModelForBatch(
  provider: ModelProvider,
  instruction: string,
  scope: AiScope,
  batch: AiBlockInput[],
  constraints: AiConstraints,
  voiceReference: string[],
): Promise<{
  edits: AiEdit[];
  summary: string;
  /** Blocks whose model text was set aside for breaking a stated constraint. */
  rejected: AiBlockInput[];
}> {
  const constraintPayload: Record<string, unknown> = {};
  if (constraints.preserveNumbers) constraintPayload.keepNumbersUnchanged = true;
  if (constraints.preserveNames) constraintPayload.keepNamesUnchanged = true;
  if (constraints.wordLimit !== undefined) {
    constraintPayload.maxWordsPerBlock = constraints.wordLimit;
  }
  if (constraints.maxSentences !== undefined) {
    constraintPayload.maxSentencesPerBlock = constraints.maxSentences;
  }
  if (constraints.ratio !== undefined) {
    constraintPayload.targetLengthRatio = constraints.ratio;
  }

  const user = JSON.stringify({
    instruction,
    scope: scope === "document" ? "whole document" : "selected blocks only",
    ...(Object.keys(constraintPayload).length > 0
      ? { constraints: constraintPayload }
      : {}),
    ...(voiceReference.length > 0 ? { voiceReference } : {}),
    blocks: batch.map((block) => ({
      id: block.id,
      text: block.text,
      fontSize: block.fontSize,
      fontFamily: block.fontFamily,
      fontName: block.fontName,
      font: block.font,
      bold: block.bold,
      italic: block.italic,
      color: block.color,
      align: block.align,
      ...(block.signature ? { signature: true } : {}),
    })),
  });

  const raw = await callModel(provider, SYSTEM_PROMPT, user);
  const reply = parseModelJson(raw);
  const byId = new Map(batch.map((block) => [block.id, block]));
  const allowDelete = /\b(delete|remove|clear|drop|erase)\b/i.test(instruction);
  const edits: AiEdit[] = [];
  const rejected: AiBlockInput[] = [];
  const seen = new Set<string>();

  for (const edit of reply.edits) {
    const id = edit.id ?? edit.blockId;
    if (!id || seen.has(id)) continue;
    const original = byId.get(id);
    if (!original) continue;
    if (typeof edit.text === "string" && edit.text.length > 30000) continue;
    const style = sanitizeStyle(edit.style, original);

    let text =
      typeof edit.text === "string" ? cleanModelText(edit.text) : undefined;
    let skipText = false;
    if (text !== undefined && !text.trim() && !allowDelete) skipText = true;
    if (
      text !== undefined &&
      text.trim() &&
      constraints.preserveNumbers &&
      // Dates are excluded: an instruction to change dates legitimately
      // changes their numbers, while amounts must still survive intact.
      missingNumbers(stripDates(original.text), stripDates(text)).length > 0
    ) {
      // The edit lost a number the person asked to keep: set its text aside
      // (the built-in engine retries that block) but keep any styling.
      skipText = true;
      rejected.push(original);
    }
    if (
      text !== undefined &&
      text.trim() &&
      !constraints.allowExpand &&
      text.length > original.text.length * 4 + 200
    ) {
      skipText = true;
      rejected.push(original);
    }
    if (text !== undefined && !skipText && text.trim()) {
      if (
        constraints.wordLimit !== undefined &&
        wordCount(text) > constraints.wordLimit
      ) {
        text = limitToWords(text, constraints.wordLimit);
      }
      if (constraints.maxSentences !== undefined) {
        text = limitToSentences(text, constraints.maxSentences);
      }
    }

    const hasText = text !== undefined && !skipText;
    const textChanged = hasText && (text as string) !== original.text;
    const textDeleted = hasText && !(text as string).trim() && allowDelete;
    if (!textChanged && !textDeleted && !style) continue;
    seen.add(id);
    const next: AiEdit = { blockId: id };
    if (hasText) next.text = text as string;
    if (style) next.style = style;
    edits.push(next);
  }

  return { edits, summary: sanitizeSummary(reply.summary), rejected };
}

function mergeEdits(edits: AiEdit[]): AiEdit[] {
  const merged = new Map<string, AiEdit>();
  for (const edit of edits) {
    const previous = merged.get(edit.blockId);
    if (!previous) {
      merged.set(edit.blockId, { ...edit, style: edit.style ? { ...edit.style } : undefined });
      continue;
    }
    merged.set(edit.blockId, {
      blockId: edit.blockId,
      text: edit.text ?? previous.text,
      style: { ...(previous.style ?? {}), ...(edit.style ?? {}) },
    });
  }
  return [...merged.values()].filter(
    (edit) =>
      (typeof edit.text === "string") ||
      (edit.style !== undefined && Object.keys(edit.style).length > 0),
  );
}

const READING_FIX_CUE = /\b(?:misread\w*|reading errors?|ocr|text recognition)\b/i;

/**
 * “Keep every number exactly as it is” is a promise, whichever engine made
 * the edit: a text change that would drop one of those numbers loses its
 * text (styling may still apply). Repairing misread digits is exempt —
 * there, changing the digits back is the whole point of the ask.
 */
function guardKeptNumbers(
  edits: AiEdit[],
  blocks: AiBlockInput[],
  instruction: string,
): { edits: AiEdit[]; dropped: number } {
  if (
    !parseAiConstraints(instruction).preserveNumbers ||
    READING_FIX_CUE.test(instruction)
  ) {
    return { edits, dropped: 0 };
  }
  const originals = new Map(blocks.map((block) => [block.id, block.text] as const));
  let dropped = 0;
  const guarded: AiEdit[] = [];
  for (const edit of edits) {
    if (edit.text === undefined) {
      guarded.push(edit);
      continue;
    }
    const original = originals.get(edit.blockId);
    if (
      original !== undefined &&
      missingNumbers(stripDates(original), stripDates(edit.text)).length > 0
    ) {
      dropped += 1;
      if (edit.style) guarded.push({ blockId: edit.blockId, style: edit.style });
      continue;
    }
    guarded.push(edit);
  }
  return { edits: guarded, dropped };
}

/**
 * Turn a natural-language instruction into block edits. A connected model is
 * used when available; otherwise (and whenever a call fails) the local engine
 * handles the request. Every model response is validated before it can reach
 * the editor.
 */
export async function askDocUnfold(input: {
  instruction: string;
  scope: AiScope;
  blocks: AiBlockInput[];
  /** Asked before a connected model is used, with how many calls it will take. */
  mayCallModel?: (calls: number) => boolean;
}): Promise<AskResponse> {
  const { instruction, scope } = input;
  const blocks = input.blocks.filter((block) => block.text.trim().length > 0);

  if (blocks.length === 0) {
    return {
      edits: [],
      message: "There is no editable text in that selection.",
      engine: "ai",
      engineLabel: "DocUnfold AI",
    };
  }

  // A plain question about the document is answered by quoting the matching
  // line — instant and checkable, whichever engine would otherwise run.
  const answer = answerQuestion(instruction, blocks, scope);
  if (answer) {
    return {
      ...answer,
      engine: "ai",
      engineLabel: "DocUnfold AI",
      fallbackReason: null,
    };
  }

  const builtIn = (fallbackReason: string | null): AskResponse => {
    const local = localAsk(instruction, blocks, scope);
    const { edits, dropped } = guardKeptNumbers(local.edits, blocks, instruction);
    return {
      edits,
      message:
        dropped > 0 && edits.length === 0
          ? "Nothing changed — that edit would have altered numbers you asked to keep exactly as they are."
          : local.message,
      engine: "ai",
      engineLabel: "DocUnfold AI",
      fallbackReason,
    };
  };

  const provider = getProvider();
  if (!provider) return builtIn(null);

  const constraints = parseAiConstraints(instruction);
  // A snippet of the document's own opening, handed to every batch in
  // parallel so the whole pass keeps one voice and one set of terms.
  const voiceReference = blocks
    .slice(0, 2)
    .map((block) => block.text.replace(/\s+/g, " ").trim().slice(0, 400))
    .filter(Boolean);

  const batches = batchBlocks(blocks);
  const modelBatches = batches.slice(0, MODEL_MAX_BATCHES);
  if (input.mayCallModel && !input.mayCallModel(modelBatches.length)) {
    return builtIn(
      "AI drafting is busy right now, so the included tools handled this one. Try again in a few minutes.",
    );
  }
  const overflowBlocks = batches
    .slice(MODEL_MAX_BATCHES)
    .flatMap((batch) => batch);

  const results = await Promise.allSettled(
    modelBatches.map((batch) =>
      askModelForBatch(
        provider,
        instruction,
        scope,
        batch,
        constraints,
        voiceReference,
      ),
    ),
  );

  const allEdits: AiEdit[] = [];
  const summaries: string[] = [];
  const failedBatches: AiBlockInput[][] = [];
  const rejectedBlocks: AiBlockInput[] = [];
  let succeeded = 0;

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      succeeded += 1;
      allEdits.push(...result.value.edits);
      rejectedBlocks.push(...result.value.rejected);
      if (result.value.summary) summaries.push(result.value.summary);
    } else {
      // The status code is enough to spot a bad key or a retired model.
      console.error("[docunfold] model call failed", result.reason);
      failedBatches.push(modelBatches[index]);
    }
  });

  if (succeeded === 0) {
    const local = localAsk(instruction, blocks, scope);
    const { edits, dropped } = guardKeptNumbers(local.edits, blocks, instruction);
    return {
      edits,
      message:
        dropped > 0 && edits.length === 0
          ? "Nothing changed — that edit would have altered numbers you asked to keep exactly as they are."
          : local.message,
      engine: "ai",
      engineLabel: "DocUnfold AI",
      fallbackReason:
        "AI drafting didn’t return usable edits for that, so the included tools handled it instead.",
    };
  }

  let usedLocal = false;
  // Blocks whose model text broke a stated constraint get a second chance
  // with the built-in engine, which checks the same constraints itself.
  if (rejectedBlocks.length > 0) {
    const local = localAsk(instruction, rejectedBlocks, scope);
    const { edits } = guardKeptNumbers(local.edits, rejectedBlocks, instruction);
    if (edits.length > 0) {
      allEdits.push(...edits);
      usedLocal = true;
      summaries.push("");
    }
  }
  const fallbackBlocks = [...failedBatches.flat(), ...overflowBlocks];
  if (fallbackBlocks.length > 0) {
    const local = localAsk(instruction, fallbackBlocks, scope);
    const { edits } = guardKeptNumbers(local.edits, fallbackBlocks, instruction);
    if (edits.length > 0) {
      allEdits.push(...edits);
      usedLocal = true;
      summaries.push("");
    }
  }

  const edits = mergeEdits(allEdits);
  const summary = summaries.find((item) => item.length > 0) ?? "";
  let message = summary
    ? withPeriod(summary)
    : edits.length > 0
      ? `Updated ${countLabel(edits.length)}.`
      : "Nothing needed changing for that request.";

  if (edits.length > 0) {
    message = `${message.replace(/[.\s]+$/, "")} · ${countLabel(edits.length)} changed.`;
  }

  const notes: string[] = [];
  if (rejectedBlocks.length > 0) {
    notes.push(
      `${countLabel(rejectedBlocks.length)} were set aside because the AI’s wording didn’t honour your constraints (such as keeping numbers unchanged)${
        usedLocal
          ? " and were retried with the included tools"
          : " and left as they were"
      }.`,
    );
  } else if (usedLocal || failedBatches.length > 0) {
    notes.push(
      "Some sections were handled by the included tools because AI drafting didn’t return usable edits for them.",
    );
  }
  if (overflowBlocks.length > 0) {
    notes.push(
      "This is a very long file, so the tail was edited separately. For a consistent voice on long documents, edit one section at a time.",
    );
  }

  return {
    edits,
    message: notes.length > 0 ? `${message} ${notes.join(" ")}` : message,
    engine: "ai",
    engineLabel: "DocUnfold AI",
    fallbackReason: notes.length > 0 ? notes.join(" ") : null,
  };
}
