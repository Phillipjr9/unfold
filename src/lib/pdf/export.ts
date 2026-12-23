"use client";

import type { Paragraph as DocxParagraph } from "docx";
import type { PDFPage } from "pdf-lib";
import type { DocumentFont } from "@/lib/fonts/document";
import { barsOf, growthsOf, layoutRetyped, piecesOf, placeLines, retypedBlocks, type Layout, type Rect } from "@/lib/fonts/layout";
import { resolveFont } from "@/lib/fonts/resolve";
import { clamp, fileStem, getDocxFontName, normalizeHexColor } from "@/lib/format";
import type { NamedFile } from "@/lib/files";
import { canvasFrom, changedBlocks, jpegQuality, loadImage } from "@/lib/image/cleanup";
import { composePicture, type Composed } from "@/lib/image/compose";
import { renderPicture } from "@/lib/image/export";
import { shiftedBlock, shiftedLayout, type Growth, type Shift } from "@/lib/image/reflow";
import { decodePicture, drawBitmap } from "@/lib/image/import";
import { renderScanPage } from "@/lib/pdf/import";
import { openOriginal } from "@/lib/pdf/original";
import { measureRuns, PdfTextWriter, prepare } from "@/lib/pdf/text";
import type { PageState, SourceType, TextBlock } from "@/lib/types";

export type ExportFormat = "pdf" | "jpg" | "png" | "docx" | "md" | "txt";

export type ExportInput = {
  pages: PageState[];
  images: Record<number, string>;
  title: string;
  format: ExportFormat;
  /** PDF only: lay invisible text over page images so it can be selected. */
  selectableText?: boolean;
  /** The imported file. Unchanged PDF pages are copied from it. */
  source?: ArrayBuffer | null;
  sourceType?: SourceType;
  /** The fonts read from an imported PDF. */
  fonts?: DocumentFont[];
};

export type ExportResult = {
  /** Characters in edited text that the fonts couldn't write as typed. */
  simplified: number;
  /** The finished file. Nothing is downloaded: that's the caller's choice. */
  file: NamedFile;
  /** Each page's picture, when `file` is a ZIP of them. */
  pages?: NamedFile[];
};

function hexToRgb(hex: string): [number, number, number] {
  const normalized = normalizeHexColor(hex, "#17211c").slice(1);
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ];
}

function weightedBodySize(pages: PageState[]): number {
  const entries: Array<{ value: number; weight: number }> = [];
  for (const page of pages) {
    for (const block of page.blocks) {
      const text = block.text.trim();
      if (!text || text.length < 30 || /^[•▪◦‣·●○]/.test(text)) continue;
      entries.push({ value: block.fontSize, weight: Math.min(text.length, 160) });
    }
  }
  if (entries.length === 0) return 11;
  entries.sort((a, b) => a.value - b.value);
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let running = 0;
  for (const entry of entries) {
    running += entry.weight;
    if (running >= total / 2) return entry.value;
  }
  return entries[entries.length - 1].value;
}

function exportFilename(title: string, extension: string, suffix = ""): string {
  return `${fileStem(title) || "unfold-document"}${suffix}.${extension}`;
}

// ---------------------------------------------------------------------------
// PDF: pages with no changes are copied from the imported file. The rest keep
// the original page as an image with the changed words painted out of it, set
// the new text in the document's fonts, and lay invisible text over everything
// else so it can still be selected.
// ---------------------------------------------------------------------------

/** Ascent and descent when the font file doesn't say. */
const METRICS = { ascent: 0.9, descent: 0.23 };

const unit = (hex: string): [number, number, number] => {
  const [r, g, b] = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
};

async function dataUrlBytes(url: string): Promise<ArrayBuffer> {
  return (await fetch(url)).arrayBuffer();
}

/**
 * The page image to put behind a rebuilt page, with changed words removed, and
 * where the new text of blocks read from a picture goes.
 */
async function pageImage(
  input: ExportInput,
  page: PageState,
  index: number,
  /** Where the PDF's own changed words are. */
  covers: Array<Rect & { color: string }>,
  /** And which of its text now takes more or fewer lines. */
  grown: Growth[],
): Promise<{ bytes: ArrayBuffer; png?: boolean; composed: Map<string, Composed>; shifts: Shift[] }> {
  const rendered = input.images[page.sourcePageIndex as number];
  if (!rendered) {
    throw new Error(`The background for page ${index + 1} isn’t ready yet. Give it a second and try again.`);
  }
  const changed = changedBlocks(page);
  const picture = input.sourceType !== undefined && input.sourceType !== "application/pdf";
  // Text added to a scan is set in the scan's lettering too.
  const added = page.blocks.some((block) => block.ocr) && page.blocks.some((block) => block.isNew);

  let canvas: HTMLCanvasElement | null = null;
  if (picture && input.source) {
    // The editor shows a smaller copy; export the picture at full size.
    const bitmap = await decodePicture(input.source, input.sourceType as string);
    canvas = drawBitmap(bitmap, 1);
    bitmap.close();
  } else if (input.source && (added || changed.some((block) => block.ocr))) {
    // Scans are only previewed at screen resolution.
    canvas = await renderScanPage(input.source, page.sourcePageIndex as number);
  } else if (input.source && !picture) {
    // What isn't retyped is seen in this picture, so it is drawn finely enough to print.
    canvas = await renderScanPage(input.source, page.sourcePageIndex as number, 3600, 4);
  }
  if (!canvas && changed.length === 0 && !added) return { bytes: await dataUrlBytes(rendered), composed: new Map(), shifts: [] };

  canvas ??= canvasFrom(await loadImage(rendered));
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  // Words that stay are in the image; new ones are set as PDF text on top.
  const { composed, shifts } = await composePicture(context, page, input.fonts ?? [], { typeset: false, covers, grown });
  const jpeg = canvas.toDataURL("image/jpeg", jpegQuality(canvas));
  // A page of flat colour and type is exact as PNG and no bigger; a photograph isn't.
  const png = picture ? undefined : canvas.toDataURL("image/png");
  const exact = png !== undefined && png.length < jpeg.length * 1.2;
  return { bytes: await dataUrlBytes(exact ? png : jpeg), png: exact, composed, shifts };
}

/** Set the new words of a block read from a picture, where the picture has them. */
async function drawComposedText(
  writer: PdfTextWriter,
  pdfPage: PDFPage,
  block: TextBlock,
  { resolved, placed }: Composed,
  selectable: boolean,
): Promise<number> {
  const faces = await writer.chain(resolved);
  const size = clamp(block.fontSize, 4, 300);
  const spacing = (block.letterSpacing ?? 0) * size;
  let simplified = 0;
  for (const piece of placed) {
    // Words shown by the picture only need to be findable, and new ones always.
    if (!piece.typeset && !piece.fresh && !selectable) continue;
    const prepared = prepare(piece.text, faces);
    const natural = measureRuns(prepared.runs, size, spacing);
    if (piece.typeset) simplified += prepared.simplified;
    await writer.draw(pdfPage, prepared.runs, piece.x, piece.baseline, {
      size,
      spacing,
      angle: block.angle,
      color: unit(piece.color ?? block.color),
      squeeze: !piece.typeset && natural > 0 ? clamp(piece.width / natural, 0.2, 5) : 1,
      invisible: !piece.typeset,
    });
  }
  return simplified;
}

/** Unseen text over the page image, so copying and searching still work. */
async function drawHiddenText(
  writer: PdfTextWriter,
  pdfPage: PDFPage,
  block: TextBlock,
  page: PageState,
  fonts: DocumentFont[],
): Promise<void> {
  if (!block.text.trim()) return;
  const resolved = resolveFont(block, block.text, fonts);
  const faces = await writer.chain(resolved);
  const spacing = (block.letterSpacing ?? 0) * block.fontSize;
  const measure = (value: string) => measureRuns(prepare(value, faces).runs, block.fontSize, spacing);
  // Documents saved before lines were recorded get estimated positions.
  const lines = block.lines ?? placeLines(block, page, block.text, measure, METRICS);
  for (const line of lines) {
    const { runs } = prepare(line.text, faces);
    const natural = measureRuns(runs, block.fontSize, spacing);
    await writer.draw(pdfPage, runs, line.x, line.baseline, {
      size: block.fontSize,
      spacing,
      color: [0, 0, 0],
      angle: block.angle,
      // Stretch to the printed width so selection highlights land on the words.
      squeeze: natural > 0 ? clamp(line.width / natural, 0.2, 5) : 1,
      invisible: true,
    });
  }
}

/** A changed or added block, wrapped and placed with the fonts it will be written in. */
async function setText(writer: PdfTextWriter, block: TextBlock, page: PageState, fonts: DocumentFont[]) {
  const value = block.text.trim();
  const resolved = resolveFont(block, value || block.originalText, fonts);
  const faces = await writer.chain(resolved);
  const size = clamp(block.fontSize, 4, 300);
  const spacing = (block.letterSpacing ?? 0) * size;

  let simplified = 0;
  const writable = value
    .split("\n")
    .map((paragraph) => {
      const prepared = prepare(paragraph, faces);
      simplified += prepared.simplified;
      return prepared.runs.map((run) => run.text).join("");
    })
    .join("\n");
  const measure = (text: string) => measureRuns(prepare(text, faces).runs, size, spacing);
  const metrics = {
    ascent: faces[0].ascent ?? faces[1]?.ascent ?? METRICS.ascent,
    descent: faces[0].descent ?? faces[1]?.descent ?? METRICS.descent,
  };
  // Added text just wraps. The PDF's own is placed with its neighbours, by `layoutRetyped`.
  const lines = writable && (block.isNew || block.ocr) ? placeLines(block, page, writable, measure, metrics) : [];
  const layout: Layout = { lines, kept: [], covers: [] };
  return { faces, size, spacing, simplified, text: writable, measure, metrics, layout };
}

type SetText = Awaited<ReturnType<typeof setText>>;

/** Write a block set by `setText`. */
async function drawText(writer: PdfTextWriter, pdfPage: PDFPage, block: TextBlock, set: SetText): Promise<void> {
  for (const line of set.layout.lines) {
    for (const bar of barsOf(line, set.size, "under")) writer.fill(pdfPage, bar, unit(bar.color));
    for (const piece of piecesOf(line, set.measure)) {
      await writer.draw(pdfPage, prepare(piece.text, set.faces).runs, piece.x, line.baseline, {
        size: set.size,
        spacing: set.spacing,
        color: unit(line.mark?.color ?? block.color),
      });
    }
    for (const bar of barsOf(line, set.size, "over")) writer.fill(pdfPage, bar, unit(bar.color));
  }
}

async function exportPdf(input: ExportInput): Promise<ExportResult> {
  const pages = input.pages;
  if (pages.length === 0) throw new Error("There are no pages to export.");
  const pdfLib = await import("pdf-lib");
  const { default: fontkit } = await import("@pdf-lib/fontkit");

  const picture = input.sourceType !== undefined && input.sourceType !== "application/pdf";
  const unchanged = (page: PageState) =>
    page.sourcePageIndex !== null && page.blocks.every((block) => !block.isNew && !block.edited);
  const original =
    input.source && !picture
      ? await openOriginal(input.source, pages.filter(unchanged).map((page) => page.sourcePageIndex as number))
      : null;
  const plan = pages.map((page) =>
    original && unchanged(page) && original.copyable.has(page.sourcePageIndex as number)
      ? page.sourcePageIndex
      : null,
  );

  const output = await pdfLib.PDFDocument.create();
  const writer = new PdfTextWriter(pdfLib, output, fontkit);
  // One pass for the originals, so shared fonts and images are stored once.
  const wanted = [...new Set(plan.filter((index): index is number => index !== null))];
  const copies = original ? await output.copyPages(original.document, wanted) : [];
  const placed = new Set<number>();
  const fonts = input.fonts ?? [];
  let simplified = 0;

  for (const [index, page] of pages.entries()) {
    const source = plan[index];
    if (source !== null && original) {
      // A duplicated page needs its own page object.
      output.addPage(
        placed.has(source) ? (await output.copyPages(original.document, [source]))[0] : copies[wanted.indexOf(source)],
      );
      placed.add(source);
      continue;
    }

    const pdfPage = output.addPage([page.width, page.height]);
    // Changed words are placed first: it decides what has to be painted out.
    const typed = new Map<string, SetText>();
    for (const block of retypedBlocks(page)) typed.set(block.id, await setText(writer, block, page, fonts));
    for (const [id, layout] of layoutRetyped(page, (block) => typed.get(block.id)!)) typed.get(id)!.layout = layout;
    let composed = new Map<string, Composed>();
    let shifts: Shift[] = [];
    if (page.sourcePageIndex === null) {
      pdfPage.drawRectangle({ x: 0, y: 0, width: page.width, height: page.height, color: pdfLib.rgb(...unit(page.background)) });
    } else {
      const covers = page.blocks.flatMap((block) =>
        (typed.get(block.id)?.layout.covers ?? []).map((cover) => ({ ...cover, color: block.background })),
      );
      const grown = growthsOf(page, new Map([...typed].map(([id, set]) => [id, set.layout])));
      const background = await pageImage(input, page, index, covers, grown);
      composed = background.composed;
      shifts = background.shifts;
      const image = await (background.png ? output.embedPng(background.bytes) : output.embedJpg(background.bytes));
      pdfPage.drawImage(image, { x: 0, y: 0, width: page.width, height: page.height });
    }

    // In reading order, so copied text comes out in the right sequence.
    for (const block of page.blocks) {
      const redrawn = composed.get(block.id);
      if (redrawn) {
        simplified += await drawComposedText(writer, pdfPage, block, redrawn, Boolean(input.selectableText));
      } else if (block.isNew || block.edited || typed.has(block.id)) {
        const set = typed.get(block.id) ?? (await setText(writer, block, page, fonts));
        if (!block.isNew) set.layout = shiftedLayout(shifts, block, set.layout);
        if (set.layout.lines.length) simplified += set.simplified;
        await drawText(writer, pdfPage, block, set);
        // Lines left as printed are in the image; they stay findable.
        if (set.layout.kept.length) {
          await drawHiddenText(writer, pdfPage, { ...block, lines: set.layout.kept }, page, fonts);
        }
      } else if (input.selectableText) {
        await drawHiddenText(writer, pdfPage, shiftedBlock(shifts, block), page, fonts);
      }
    }
  }

  await writer.finish();
  const bytes = await output.save();
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  return { simplified, file: { blob, name: exportFilename(input.title, "pdf", "-edited") } };
}

// ---------------------------------------------------------------------------
// Reflow formats: DOCX, Markdown, and plain text.
// ---------------------------------------------------------------------------

type TextUnit = { text: string; bullet: boolean };

function splitUnits(text: string): TextUnit[] {
  const lines = text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length <= 1) {
    const single = (lines[0] ?? "").trim();
    if (!single) return [];
    const bullet = /^[•▪◦‣·●○]\s+(.*)$/.exec(single);
    if (bullet) return [{ text: bullet[1], bullet: true }];
    const numbered = /^\d{1,2}[.)]\s+(.*)$/.exec(single);
    if (numbered) return [{ text: numbered[1], bullet: true }];
    return [{ text: single, bullet: false }];
  }
  return lines.flatMap((line): TextUnit[] => {
    const bullet = /^[•▪◦‣·●○]\s+(.*)$/.exec(line);
    if (bullet) return [{ text: bullet[1], bullet: true }];
    const numbered = /^\d{1,2}[.)]\s+(.*)$/.exec(line);
    if (numbered) return [{ text: numbered[1], bullet: true }];
    return [{ text: line, bullet: false }];
  });
}

function headingDepth(
  block: TextBlock,
  bodySize: number,
  isSingleTextUnit: boolean,
): number {
  if (!isSingleTextUnit) return 0;
  if (block.text.trim().length > 220) return 0;
  const ratio = block.fontSize / bodySize;
  if (ratio >= 1.95) return 1;
  if (ratio >= 1.55) return 2;
  if (ratio >= 1.3) return 3;
  return 0;
}

async function exportDocx(input: ExportInput): Promise<NamedFile> {
  const {
    AlignmentType,
    Document,
    HeadingLevel,
    Packer,
    PageBreak,
    Paragraph,
    TextRun,
  } = await import("docx");
  const bodySize = weightedBodySize(input.pages);
  const children: DocxParagraph[] = [];

  const alignmentFor = (align: TextBlock["align"]) =>
    align === "center"
      ? AlignmentType.CENTER
      : align === "right"
        ? AlignmentType.RIGHT
        : AlignmentType.LEFT;

  input.pages.forEach((page, pageIndex) => {
    if (pageIndex > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }
    for (const block of page.blocks) {
      const units = splitUnits(block.text);
      if (units.length === 0) continue;
      const depth = headingDepth(
        block,
        bodySize,
        units.length === 1 && !units[0].bullet,
      );

      for (const unit of units) {
        const heading =
          depth === 1
            ? HeadingLevel.HEADING_1
            : depth === 2
              ? HeadingLevel.HEADING_2
              : depth === 3
                ? HeadingLevel.HEADING_3
                : undefined;

        children.push(
          new Paragraph({
            heading,
            alignment: alignmentFor(block.align),
            bullet: unit.bullet ? { level: 0 } : undefined,
            spacing: {
              before: heading ? 200 : 0,
              after: heading ? 140 : 90,
              line: Math.round(clamp(block.lineHeight, 1, 2.2) * 240),
            },
            children: [
              new TextRun({
                text: unit.text,
                bold: block.bold || Boolean(heading),
                italics: block.italic,
                size: Math.round(clamp(block.fontSize, 6, 96) * 2),
                color: normalizeHexColor(block.color, "#17211c").slice(1),
                font: getDocxFontName(block.fontFamily, block.fontName),
              }),
            ],
          }),
        );
      }
    }
  });

  if (children.length === 0) {
    children.push(new Paragraph({ text: "" }));
  }

  const doc = new Document({
    creator: "Unfold PDF",
    title: input.title,
    description: "Exported from Unfold",
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
          },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  return { blob, name: exportFilename(input.title, "docx") };
}

function blockToMarkdown(block: TextBlock, bodySize: number): string {
  const units = splitUnits(block.text);
  if (units.length === 0) return "";
  const depth = headingDepth(block, bodySize, units.length === 1 && !units[0].bullet);
  if (depth > 0 && units.length === 1) {
    return `${"#".repeat(depth)} ${units[0].text}`;
  }

  const chunks: string[] = [];
  let bullets: string[] = [];
  const flushBullets = () => {
    if (bullets.length > 0) {
      chunks.push(bullets.join("\n"));
      bullets = [];
    }
  };
  for (const unit of units) {
    if (unit.bullet) {
      bullets.push(`- ${unit.text}`);
    } else {
      flushBullets();
      chunks.push(unit.text);
    }
  }
  flushBullets();
  return chunks.join("\n\n");
}

function exportMarkdown(input: ExportInput): NamedFile {
  const bodySize = weightedBodySize(input.pages);
  const pageChunks = input.pages.map((page) =>
    page.blocks
      .map((block) => blockToMarkdown(block, bodySize))
      .filter(Boolean)
      .join("\n\n"),
  );
  const content = pageChunks.filter(Boolean).join("\n\n---\n\n").trim();
  const blob = new Blob([content ? `${content}\n` : ""], { type: "text/markdown;charset=utf-8" });
  return { blob, name: exportFilename(input.title, "md") };
}

function exportTxt(input: ExportInput): NamedFile {
  const pageChunks = input.pages.map((page) =>
    page.blocks
      .map((block) => block.text.trim())
      .filter(Boolean)
      .join("\n\n"),
  );
  const content = pageChunks.filter(Boolean).join("\n\n").trim();
  const blob = new Blob([content ? `${content}\n` : ""], { type: "text/plain;charset=utf-8" });
  return { blob, name: exportFilename(input.title, "txt") };
}

/** Each page as a picture, zipped when there is more than one. */
async function exportPicture(input: ExportInput, format: "jpg" | "png"): Promise<ExportResult> {
  if (input.pages.length === 0) throw new Error("There are no pages to export.");
  const files: Blob[] = [];
  let simplified = 0;
  for (const page of input.pages) {
    const rendered = await renderPicture(input, page, format);
    files.push(rendered.blob);
    simplified += rendered.simplified;
  }
  const name = exportFilename(input.title, format, "-edited");
  if (files.length === 1) return { simplified, file: { blob: files[0], name } };
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  files.forEach((file, index) => zip.file(`page-${index + 1}.${format}`, file));
  const archive = await zip.generateAsync({ type: "blob" });
  return {
    simplified,
    file: { blob: archive, name: exportFilename(input.title, "zip", "-edited") },
    pages: files.map((blob, index) => ({ blob, name: name.replace(/\.(\w+)$/, `-page-${index + 1}.$1`) })),
  };
}

export async function exportDocument(input: ExportInput): Promise<ExportResult> {
  switch (input.format) {
    case "pdf":
      return exportPdf(input);
    case "jpg":
    case "png":
      return exportPicture(input, input.format);
    case "docx":
      return { simplified: 0, file: await exportDocx(input) };
    case "md":
      return { simplified: 0, file: exportMarkdown(input) };
    case "txt":
      return { simplified: 0, file: exportTxt(input) };
    default:
      throw new Error("Unsupported export format.");
  }
}
