"use client";

import type { Paragraph as DocxParagraph } from "docx";
import type { PDFDocument, PDFPage } from "pdf-lib";
import type { DocumentFont } from "@/lib/fonts/document";
import { barsOf, blockAtSize, displaySizeOf, fittedResets, fittedSizes, layoutChanged, layoutRetyped, movedBlock, piecesOf, placeLines, printedBounds, printedLineCover, retypedBlocks, setLinesOf, type Layout, type Rect, type SetLine, type Setting } from "@/lib/fonts/layout";
import { resolveFont, type ResolvedFont } from "@/lib/fonts/resolve";
import { clamp, fileStem, getDocxFontName, normalizeHexColor } from "@/lib/format";
import type { NamedFile } from "@/lib/files";
import { registerDocumentFonts } from "@/lib/fonts/document";
import { canvasFrom, erasePrinted, jpegQuality, loadImage, paintCovers } from "@/lib/image/cleanup";
import { drawPicture } from "@/lib/image/render";
import type { Composed } from "@/lib/image/compose";
import { renderPicture } from "@/lib/image/export";
import { movedOf, printedBlock, printedLinesOf, roomForWide, shiftedBlock, shiftedLayout, type Shift } from "@/lib/image/reflow";
import { renderScanPage } from "@/lib/pdf/import";
import { readBlockStyle, type StyleReading } from "@/lib/image/stylefit";
import { openOriginal, type OriginalPdf } from "@/lib/pdf/original";
import { measureRuns, PdfTextWriter, prepare } from "@/lib/pdf/text";
import type { PageState, SourceType, TextBlock, TextLine } from "@/lib/types";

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
      entries.push({ value: displaySizeOf(block), weight: Math.min(text.length, 160) });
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
  return `${fileStem(title) || "docunfold-document"}${suffix}.${extension}`;
}

// ---------------------------------------------------------------------------
// PDF: pages with no changes are copied from the imported file, and a page of
// the PDF's own text is set in the PDF's own fonts, changed words included
// where their style could be read off the rendering.
// Every other page is drawn as a picture, the way the editor shows it and a
// JPEG of it is saved, with invisible text laid over everything so it can
// still be selected.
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

/** Set the new words of a block read from a picture, where the picture has them. */
async function drawComposedText(
  writer: PdfTextWriter,
  pdfPage: PDFPage,
  block: TextBlock,
  { resolved, placed, fontSize }: Composed,
  fonts: DocumentFont[],
): Promise<void> {
  const faces = await writer.chain(resolved);
  const size = clamp(fontSize ?? block.fontSize, 4, 300);
  for (const piece of placed) {
    // The words are in the page's image already; they are laid over it unseen, so they can be found and copied.
    const styled = piece.style && (piece.style.bold !== undefined || piece.style.italic !== undefined);
    const own = styled ? await writer.chain(resolveFont({ ...block, ...piece.style }, piece.text, fonts)) : faces;
    const prepared = prepare(piece.text, own);
    const at = clamp(piece.style?.size ?? size, 4, 300);
    const spacing = (block.letterSpacing ?? 0) * at;
    const natural = measureRuns(prepared.runs, at, spacing);
    await writer.draw(pdfPage, prepared.runs, piece.x, piece.baseline, {
      size: at,
      spacing,
      angle: block.angle,
      color: [0, 0, 0],
      squeeze: natural > 0 ? clamp(piece.width / natural, 0.2, 5) : 1,
      invisible: true,
    });
  }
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
async function setText(writer: PdfTextWriter, block: TextBlock, page: PageState, fonts: DocumentFont[], fitted?: number) {
  const value = block.text.trim();
  const resolved = resolveFont(block, value || block.originalText, fonts);
  const faces = await writer.chain(resolved);
  const size = clamp(fitted ?? block.fontSize, 4, 300);

  let simplified = 0;
  const writable = value
    .split("\n")
    .map((paragraph) => {
      const prepared = prepare(paragraph, faces);
      simplified += prepared.simplified;
      return prepared.runs.map((run) => run.text).join("");
    })
    .join("\n");
  const measureIn = (chain: typeof faces, at: number) => (text: string) => measureRuns(prepare(text, chain).runs, at, (block.letterSpacing ?? 0) * at);
  const metrics = {
    ascent: faces[0].ascent ?? faces[1]?.ascent ?? METRICS.ascent,
    descent: faces[0].descent ?? faces[1]?.descent ?? METRICS.descent,
  };
  // Added text just wraps. The PDF's own is placed with its neighbours, by `layoutRetyped`.
  const measure = measureIn(faces, size);
  const lines = writable && (block.isNew || block.ocr) ? placeLines({ ...block, fontSize: size }, page, writable, measure, metrics) : [];
  const layout: Layout = { lines, kept: [], covers: [] };
  /** The fonts a block is set in, now where they are loaded. */
  const chainNow = (own: ResolvedFont) => (writer.ready(own) ? (writer.chain(own) as unknown as typeof faces) : faces);
  /** The text's measures, and the same set bold or italic, or at another size. */
  const setting = (): Setting => ({
    text: writable,
    measure,
    metrics,
    styled: (text, look) => {
      const own = resolveFont({ ...block, bold: look.bold ?? block.bold, italic: look.italic ?? block.italic }, text, fonts);
      const chain = chainNow(own);
      // Until its own face has been fetched, the block's stands in for it.
      if (!writer.ready(own)) void writer.chain(own);
      return measureIn(chain, size)(text);
    },
    measured: (at) => ({ text: writable, measure: measureIn(faces, at), metrics }),
  });
  return { faces, size, simplified, text: writable, measure, metrics, layout, setting, page };
}

type SetText = Awaited<ReturnType<typeof setText>>;

/** The lines of a block set by `setText`, laid unseen over the page's image so the words can be found and copied. */
async function drawHiddenLines(writer: PdfTextWriter, pdfPage: PDFPage, block: TextBlock, set: SetText, fonts: DocumentFont[]): Promise<void> {
  for (const line of setLinesOf(set.layout)) await drawHiddenLine(writer, pdfPage, block, line, line.size ?? set.layout.size ?? set.size, fonts);
  // Lines left as printed are in the image; they stay findable.
  if (set.layout.kept.length || (set.layout.stand !== undefined && block.lines?.length)) {
    await drawHiddenText(writer, pdfPage, { ...block, lines: set.layout.kept.length ? set.layout.kept : block.lines }, set.page, fonts);
  }
}

async function drawHiddenLine(writer: PdfTextWriter, pdfPage: PDFPage, block: TextBlock, line: SetLine, size: number, fonts: DocumentFont[]): Promise<void> {
  const mark = line as { mark?: { bold?: boolean; italic?: boolean } };
  const own =
    mark.mark && (mark.mark.bold !== undefined || mark.mark.italic !== undefined)
      ? resolveFont({ ...block, bold: mark.mark.bold ?? block.bold, italic: mark.mark.italic ?? block.italic }, line.text, fonts)
      : resolveFont(block, line.text, fonts);
  const faces = await writer.chain(own);
  const spacing = (block.letterSpacing ?? 0) * size;
  const words = piecesOf(line, (value) => measureRuns(prepare(value, faces).runs, size, spacing));
  for (const piece of words) {
    const { runs } = prepare(piece.text, faces);
    await writer.draw(pdfPage, runs, piece.x, line.baseline, { size, spacing, color: [0, 0, 0], angle: block.angle, invisible: true });
  }
}

/**
 * A page of the PDF's own text whose words didn't change: the page as its
 * saved PDF has it, changed words painted out, the new ones set in the
 * document's fonts, and everything laid unseen over the page so it can still
 * be found and copied.
 */
async function setOriginal(
  pdfPage: PDFPage,
  page: PageState,
  index: number,
  input: ExportInput,
  original: OriginalPdf | null,
  output: PDFDocument,
  writer: PdfTextWriter,
  simplified: { count: number },
): Promise<void> {
  const fonts = input.fonts ?? [];
  // Changed words are placed first: it decides what has to be painted out.
  const typed = new Map<string, SetText>();
  for (const block of retypedBlocks(page)) typed.set(block.id, await setText(writer, block, page, fonts));
  for (const [id, layout] of await layoutRetyped(page, (block) => typed.get(block.id)!.setting())) typed.get(id)!.layout = layout;
  // Words of a picture's block that could not stand on their printed lines are set afresh there, as the picture draws them.
  const afresh = new Map<string, SetText>();
  for (const [id, size] of fittedResets(page, new Map([...typed].map(([id, set]) => [id, set.layout])))) {
    const block = page.blocks.find((each) => each.id === id);
    if (!block) continue;
    let atSize = size;
    let set = await setText(writer, blockAtSize(block, atSize), page, fonts);
    let layout: Layout = { lines: [], kept: [], covers: [], reset: true };
    for (let round = 0; round < 2; round += 1) {
      layout = { ...layoutChanged({ ...blockAtSize(block, atSize), reset: true }, page, set.text, set.measure, set.metrics), reset: true };
      const smaller = layout.lines[0]?.size;
      if (smaller === undefined || smaller >= atSize * 0.995) break;
      atSize = smaller;
      set = await setText(writer, blockAtSize(block, atSize), page, fonts);
    }
    const own = block.original?.fontSize ?? block.fontSize;
    layout.covers = block.lines?.length
      ? [{ x: Math.min(...block.lines.map((line) => line.x)) - own * 0.3, y: Math.min(...block.lines.map((line) => line.baseline)) - own * 1.05, width: Math.max(...block.lines.map((line) => line.x + line.width)) - Math.min(...block.lines.map((line) => line.x)) + own * 0.6, height: own * 1.4 }]
      : [];
    typed.set(id, (set.layout = layout) && set);
    afresh.set(id, set);
  }
  // Text set smaller to stay in its place is set in that size.
  const fitted = fittedSizes(page, new Map([...typed].map(([id, set]) => [id, set.layout])));
  for (const [id, size] of fitted) {
    const block = page.blocks.find((each) => each.id === id);
    if (block && !afresh.has(id) && !(block.ocr && typed.get(id)?.layout.size !== undefined)) typed.set(id, await setText(writer, block, page, fonts, size));
  }
  // A dragged block's kept lines are set again at its new place: their
  // printed pixels are painted out where they were printed (below), so
  // left as kept they would stand at the old place beside the moved ones.
  for (const [id, set] of typed) {
    const block = page.blocks.find((each) => each.id === id);
    if (!block || !movedOf(block) || !set.layout.kept.length) continue;
    set.layout = {
      ...set.layout,
      lines: [
        ...set.layout.lines,
        ...set.layout.kept.map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width })),
      ],
      kept: [],
    };
  }
  const coversOf = () =>
    page.blocks.flatMap((block) => (typed.get(block.id)?.layout.covers ?? []).map((cover) => ({ ...cover, color: block.background })));
  // New lines set past a column move what is printed below them.
  let room: { shifts: Shift[]; covers: Array<Rect & { color: string }> } | undefined;
  for (let pass = 0; pass < 3; pass += 1) {
    const wide = page.blocks.flatMap((block) => {
      const layout = typed.get(block.id)?.layout;
      return layout?.wide ? [{ block, layout }] : [];
    });
    const found = roomForWide(page, wide);
    if (!found.shifts.length && !found.covers.length) break;
    room = { shifts: [...(room?.shifts ?? []), ...found.shifts], covers: [...(room?.covers ?? []), ...found.covers] };
    const moved = page.blocks.flatMap((block) => {
      const layout = typed.get(block.id)?.layout;
      return layout?.moved?.length ? [movedBlock(block, layout)] : [];
    });
    typed.clear();
    for (const block of retypedBlocks(page)) typed.set(block.id, await setText(writer, block, page, fonts));
    // Words moved from where they were printed are measured as they were.
    const again = new Map<string, SetText>();
    for (const block of moved) again.set(block.id, await setText(writer, block, page, fonts));
    for (const [id, layout] of await layoutRetyped(page, (block) => again.get(block.id)?.setting() ?? typed.get(block.id)!.setting(), room.shifts)) typed.get(id)!.layout = layout;
  }
  // Where the words were printed is painted out as well as where the new
  // words now go — for a dragged block the two are different places, and
  // the old ones must not survive beside the moved ones.
  const printedCovers = page.blocks.flatMap((block) => {
    const layout = typed.get(block.id)?.layout;
    if (!layout || block.isNew) return [];
    const kept = movedOf(block) ? [] : layout.kept;
    return printedLinesOf(block)
      .filter(
        (line) =>
          !kept.some((each) => each === line || (each.baseline === line.baseline && each.x === line.x && each.text === line.text)),
      )
      .map((line) => ({ ...printedLineCover(block)(line), color: block.background }));
  });
  const covers = [...coversOf(), ...(room?.covers ?? []), ...printedCovers];
  // The page as its saved PDF draws it, finely enough to print, wherever something on it changed.
  const changed = page.blocks.some((block) => block.edited || block.isNew);
  const rendered = input.images[page.sourcePageIndex as number];
  let canvas: HTMLCanvasElement;
  if (input.source && changed) {
    canvas = await renderScanPage(input.source, page.sourcePageIndex as number, 3600, 4);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    if (covers.length) paintCovers(context, page, covers);
    if (room?.covers.length) {
      if (room.shifts.length) for (const cover of room.covers) paintCovers(context, page, [cover]);
      else erasePrinted(context, room.covers);
    }
  } else if (rendered) {
    canvas = canvasFrom(await loadImage(rendered));
  } else {
    throw new Error(`The background for page ${index + 1} isn’t ready yet. Give it a second and try again.`);
  }
  const jpeg = canvas.toDataURL("image/jpeg", jpegQuality(canvas));
  // A page of flat colour and type is exact as PNG and no bigger.
  const png = canvas.toDataURL("image/png");
  const exact = png.length < jpeg.length * 1.2;
  const image = exact ? await output.embedPng(await dataUrlBytes(png)) : await output.embedJpg(await dataUrlBytes(jpeg));
  pdfPage.drawImage(image, { x: 0, y: 0, width: page.width, height: page.height });

  const shifts = room?.shifts ?? [];
  // In reading order, so copied text comes out in the right sequence.
  for (const block of page.blocks) {
    if (block.isNew || block.edited || typed.has(block.id)) {
      const size = Math.min(block.fontSize, displaySizeOf(block), block.fittedSize ?? Infinity);
      const text = typed.get(block.id) ?? (await setText(writer, block, page, fonts, size === block.fontSize ? undefined : size));
      if (!block.isNew && !text.layout.moved) text.layout = shiftedLayout(shifts, block, text.layout);
      await drawVisibleText(writer, pdfPage, block, text, fonts, simplified);
    } else if (input.selectableText) {
      await drawHiddenText(writer, pdfPage, shiftedBlock(shifts, printedBlock(block)), page, fonts);
    }
  }
}

/** A changed or added block of the PDF's own text, set in the document's fonts where the editor shows it. `simplified` counts what the fonts couldn't write as typed. */
async function drawVisibleText(writer: PdfTextWriter, pdfPage: PDFPage, block: TextBlock, set: SetText, fonts: DocumentFont[], simplified: { count: number }): Promise<void> {
  for (const line of setLinesOf(set.layout)) {
    const at = line.size ?? set.layout.size ?? set.size;
    const mark = line as { mark?: { bold?: boolean; italic?: boolean; color?: string } };
    if (block.angle) {
      // Tilted letters stand upright in the page's image already: they are only laid over it unseen.
      await drawHiddenLine(writer, pdfPage, block, line, at, fonts);
      continue;
    }
    for (const bar of barsOf(line, at, "under")) writer.fill(pdfPage, bar, unit(bar.color));
    const own =
      mark.mark && (mark.mark.bold !== undefined || mark.mark.italic !== undefined)
        ? await writer.chain(resolveFont({ ...block, bold: mark.mark.bold ?? block.bold, italic: mark.mark.italic ?? block.italic }, line.text, []))
        : set.faces;
    for (const piece of piecesOf(line, set.measure)) {
      const prepared = prepare(piece.text, own);
      simplified.count += prepared.simplified;
      await writer.draw(pdfPage, prepared.runs, piece.x, line.baseline, {
        size: at,
        spacing: (block.letterSpacing ?? 0) * at,
        color: unit(mark.mark?.color ?? block.color),
      });
    }
    for (const bar of barsOf(line, at, "over")) writer.fill(pdfPage, bar, unit(bar.color));
  }
  // Lines left as printed are in the image; they stay findable.
  if (set.layout.kept.length || (set.layout.stand !== undefined && block.lines?.length)) {
    await drawHiddenText(writer, pdfPage, { ...block, lines: set.layout.kept.length ? set.layout.kept : block.lines }, set.page, fonts);
  }
  if (set.layout.moved?.length) await drawHiddenText(writer, pdfPage, { ...block, lines: set.layout.moved }, set.page, fonts);
}

/**
 * A page of the PDF's own text with its weight and slant as they were
 * rendered, for setting its changed words as real text: fonts the file
 * carries, and styles chosen in the panel, are trusted as they stand;
 * where the font isn't carried, the rendered page itself is measured
 * (see `readBlockStyle`). Null where that couldn't be read clearly —
 * the caller then draws the page as a picture instead, as before.
 */
async function styledForExport(page: PageState, imageUrl: string | undefined, fonts: DocumentFont[]): Promise<PageState | null> {
  const checks = page.blocks.filter(
    (block) =>
      block.edited &&
      !block.isNew &&
      !block.ocr &&
      block.original &&
      block.docFont &&
      block.lines?.length &&
      block.bold === block.original.bold &&
      block.italic === block.original.italic &&
      block.fontFamily === block.original.fontFamily,
  );
  // A built-in font's substitute is never the face the page was rendered
  // in, however the flags read: setting its changed words as visible text
  // would show a different weight from the lines around them. Those pages
  // keep the drawn path, whose new words are the page's own letters cut
  // from its rendering (with the new words still laid over unseen).
  if (checks.some((block) => resolveFont(block, block.text, fonts).origin === "standard")) return null;
  const measured = checks.filter((block) => {
    const font = fonts.find((each) => each.key === block.docFont);
    return font !== undefined && !font.embedded;
  });
  if (!measured.length) return page;
  if (!imageUrl || page.sourcePageIndex === null) return null;
  let canvas: HTMLCanvasElement;
  try {
    canvas = canvasFrom(await loadImage(imageUrl));
  } catch {
    return null;
  }
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || !canvas.width) return null;
  const scale = canvas.width / page.width;
  const readings = new Map<string, StyleReading>();
  for (const block of measured) {
    const reading = await readBlockStyle(context, block, scale, fonts);
    if (reading.bold === undefined && reading.italic === undefined) return null;
    readings.set(block.id, reading);
  }
  return {
    ...page,
    blocks: page.blocks.map((block) => {
      const reading = readings.get(block.id);
      if (!reading) return block;
      const style = {
        ...(reading.bold !== undefined ? { bold: reading.bold } : {}),
        ...(reading.italic !== undefined ? { italic: reading.italic } : {}),
      };
      return { ...block, ...style, original: block.original ? { ...block.original, ...style } : block.original };
    }),
  };
}

async function exportPdf(input: ExportInput): Promise<ExportResult> {
  const pages = input.pages;
  if (pages.length === 0) throw new Error("There are no pages to export.");
  const pdfLib = await import("pdf-lib");
  const { default: fontkit } = await import("@pdf-lib/fontkit");

  const picture = input.sourceType !== undefined && input.sourceType !== "application/pdf";
  const unchanged = (page: PageState) =>
    page.sourcePageIndex !== null && !page.pictured && page.blocks.every((block) => !block.isNew && !block.edited);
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
    let composed = new Map<string, Composed>();
    let shifts: Shift[] = [];
    // The page as exported: what the picture's words are set at can move the rest.
    let set = page;
    const own = original !== null;
    if (page.sourcePageIndex === null) {
      pdfPage.drawRectangle({ x: 0, y: 0, width: page.width, height: page.height, color: pdfLib.rgb(...unit(page.background)) });
    } else {
      const picture = input.sourceType !== undefined && input.sourceType !== "application/pdf";
      // A page of the PDF's own text is set in the PDF's own fonts, as it
      // always was — changed words included, where their rendered weight
      // and slant could be read (see `styledForExport`); the rest of the
      // page is its own rendering with the changed lines painted out.
      const ownText =
        !picture && original !== null && !page.pictured && page.sourcePageIndex !== null && page.blocks.every((block) => !block.ocr);
      const styled = ownText ? await styledForExport(page, input.images[page.sourcePageIndex as number], fonts) : null;
      if (ownText && styled) {
        const counter = { count: 0 };
        await setOriginal(pdfPage, styled, index, input, original, output, writer, counter);
        simplified += counter.count;
        continue;
      }
      // Everything else: the page is drawn the way the editor shows it, and the same way a JPEG of it is saved.
      const drawing = await drawPicture(page, { sourceType: input.sourceType, source: input.source, fonts: input.fonts ?? [], imageUrl: input.images[page.sourcePageIndex] }, { only: own });
      composed = drawing.composed;
      shifts = drawing.shifts;
      set = drawing.shown;
      const jpeg = drawing.canvas.toDataURL("image/jpeg", jpegQuality(drawing.canvas));
      // A page of flat colour and type is exact as PNG and no bigger; a photograph isn't.
    const png = own ? drawing.canvas.toDataURL("image/png") : null;
      const exact = png !== null && png.length < jpeg.length * 1.2;
      const image = exact ? await output.embedPng(await dataUrlBytes(png)) : await output.embedJpg(await dataUrlBytes(jpeg));
      pdfPage.drawImage(image, { x: 0, y: 0, width: page.width, height: page.height });
    }

    // In reading order, so copied text comes out in the right sequence. The words are in the page's image: they are laid over it unseen.
    for (const block of set.blocks) {
      const redrawn = composed.get(block.id);
      if (redrawn) {
        // Its new words are set afresh in the page's image: they are laid over it unseen, and the words they replaced are gone.
        await drawComposedText(writer, pdfPage, block, redrawn, fonts);
      } else if (block.isNew || block.edited) {
        const size = Math.min(block.fontSize, displaySizeOf(block), block.fittedSize ?? Infinity);
        const text = await setText(writer, block, set, fonts, block.reset ? undefined : size === block.fontSize ? undefined : size);
        if (!block.isNew && !text.layout.moved) text.layout = shiftedLayout(shifts, block, text.layout);
        await drawHiddenLines(writer, pdfPage, block, text, fonts);
      } else if (input.selectableText) {
        await drawHiddenText(writer, pdfPage, shiftedBlock(shifts, printedBlock(block)), set, fonts);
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
  const ratio = displaySizeOf(block) / bodySize;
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
                size: Math.round(clamp(displaySizeOf(block), 6, 96) * 2),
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
    creator: "DocUnfold PDF",
    title: input.title,
    description: "Exported from DocUnfold",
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
