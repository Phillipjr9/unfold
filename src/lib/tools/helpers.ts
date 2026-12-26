"use client";

import { PDFDocument, degrees, rgb, StandardFonts } from "pdf-lib";
import type { NamedFile } from "@/lib/files";

export function bytesFile(bytes: Uint8Array | ArrayBuffer, name: string, type = "application/pdf"): NamedFile {
  return { blob: new Blob([bytes as BlobPart], { type }), name };
}

export function textFile(text: string, name: string, type = "text/plain;charset=utf-8"): NamedFile {
  return bytesFile(new TextEncoder().encode(text), name, type);
}

// What jsPDF's built-in fonts can write: Western European characters.
const UNWRITABLE = /[^\n\r\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu;

/**
 * Makes text safe for jsPDF, where one character outside its fonts garbles the
 * whole line it is on. Such characters become "?", and `lost` says so.
 */
export function writableText(input: string): { text: string; lost: boolean } {
  let lost = false;
  const text = input
    .normalize("NFC") // an accent stored as a separate mark joins its letter
    .replace(/\t/g, "    ")
    .replace(/[\u2000-\u200a\u202f]/g, " ")
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/[\u2010\u2011\u2212]/g, "-")
    .replace(/[\v\f\u2028\u2029]/g, "\n")
    .replace(UNWRITABLE, () => {
      lost = true;
      return "?";
    });
  return { text, lost };
}

export async function readFileBuffer(file: File): Promise<ArrayBuffer> {
  return file.arrayBuffer();
}

export async function loadPdf(bytes: ArrayBuffer): Promise<ReturnType<typeof PDFDocument.load>> {
  return PDFDocument.load(bytes, { ignoreEncryption: true });
}

export async function savePdf(doc: Awaited<ReturnType<typeof PDFDocument.create>>): Promise<Uint8Array> {
  return doc.save();
}

/** The pages a list such as "3, 1-2" names, zero-based, in the order written. */
export function parsePageOrder(input: string, max: number): number[] {
  const pages = new Set<number>();
  const within = (n: string) => Math.min(max + 1, Number(n));
  for (const part of input.split(",")) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!match) continue;
    const start = within(match[1]);
    const end = within(match[2] ?? match[1]);
    const step = start <= end ? 1 : -1;
    for (let n = start; n !== end + step; n += step) {
      if (n >= 1 && n <= max) pages.add(n - 1);
    }
  }
  return [...pages];
}

export function parsePageNumbers(input: string, max: number): number[] {
  return parsePageOrder(input, max).sort((a, b) => a - b);
}

export async function mergePdfs(files: File[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const file of files) {
    const bytes = await readFileBuffer(file);
    const src = await loadPdf(bytes);
    const copied = await out.copyPages(src, src.getPageIndices());
    for (const page of copied) out.addPage(page);
  }
  return out.save();
}

export async function splitPdf(bytes: ArrayBuffer): Promise<Array<{ name: string; bytes: Uint8Array }>> {
  const src = await loadPdf(bytes);
  const indices = src.getPageIndices();
  const results: Array<{ name: string; bytes: Uint8Array }> = [];
  for (const index of indices) {
    const doc = await PDFDocument.create();
    const [page] = await doc.copyPages(src, [index]);
    doc.addPage(page);
    results.push({ name: `page-${index + 1}.pdf`, bytes: await doc.save() });
  }
  return results;
}

export async function extractPages(bytes: ArrayBuffer, keep: number[]): Promise<Uint8Array> {
  const src = await loadPdf(bytes);
  const doc = await PDFDocument.create();
  const copied = await doc.copyPages(src, keep);
  for (const page of copied) doc.addPage(page);
  return doc.save();
}

export async function removePages(bytes: ArrayBuffer, remove: number[]): Promise<Uint8Array> {
  const src = await loadPdf(bytes);
  const removeSet = new Set(remove);
  const keep = src.getPageIndices().filter((i) => !removeSet.has(i));
  if (keep.length === 0) throw new Error("You can’t remove every page.");
  return extractPages(bytes, keep);
}

export async function reorderPages(bytes: ArrayBuffer, order: number[]): Promise<Uint8Array> {
  const src = await loadPdf(bytes);
  const max = src.getPageCount();
  const clean = order.filter((i) => i >= 0 && i < max);
  if (clean.length === 0) throw new Error("No valid page order was given.");
  return extractPages(bytes, clean);
}

export async function rotatePdf(bytes: ArrayBuffer, degreesValue: number): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  for (const page of doc.getPages()) {
    const current = page.getRotation().angle;
    page.setRotation(degrees(current + degreesValue));
  }
  return doc.save();
}

export async function resizePdf(
  bytes: ArrayBuffer,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const src = await loadPdf(bytes);
  const out = await PDFDocument.create();
  for (const page of src.getPages()) {
    const embedded = await out.embedPage(page);
    const newPage = out.addPage([width, height]);
    newPage.drawPage(embedded, { x: 0, y: 0, width, height });
  }
  return out.save();
}

export async function addPageNumbers(bytes: ArrayBuffer, position = "bottom-center"): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((page, index) => {
    const { width } = page.getSize();
    const text = `${index + 1} / ${pages.length}`;
    const textWidth = font.widthOfTextAtSize(text, 9);
    const x = position === "bottom-right" ? width - textWidth - 24 : position === "bottom-left" ? 24 : (width - textWidth) / 2;
    page.drawText(text, { x, y: 18, size: 9, font, color: rgb(0.35, 0.38, 0.36) });
  });
  return doc.save();
}

export async function addWatermark(bytes: ArrayBuffer, text: string): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const size = Math.min(64, Math.max(28, width / 10));
    const textWidth = font.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: (width - textWidth) / 2,
      y: height / 2,
      size,
      font,
      color: rgb(0.75, 0.75, 0.75),
      opacity: 0.18,
      rotate: degrees(-32),
    });
  }
  return doc.save();
}

export async function coverWatermark(bytes: ArrayBuffer): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    // Cover the most common watermark zones with the page background colour.
    page.drawRectangle({ x: width * 0.15, y: height * 0.42, width: width * 0.7, height: height * 0.16, color: rgb(1, 1, 1), opacity: 1 });
    page.drawRectangle({ x: width * 0.2, y: height * 0.08, width: width * 0.6, height: height * 0.08, color: rgb(1, 1, 1), opacity: 1 });
  }
  return doc.save();
}

export async function annotatePdf(bytes: ArrayBuffer, text: string): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    page.drawRectangle({ x: 24, y: height - 64, width: Math.min(320, width - 48), height: 40, color: rgb(1, 0.95, 0.6), opacity: 0.9, borderColor: rgb(0.8, 0.6, 0.1), borderWidth: 1 });
    page.drawText(text.slice(0, 80), { x: 32, y: height - 50, size: 11, font, color: rgb(0.1, 0.1, 0.1) });
  }
  return doc.save();
}

export async function addImageToPdf(bytes: ArrayBuffer, image: File): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const imageBytes = await readFileBuffer(image);
  const embedded = image.type === "image/png" ? await doc.embedPng(imageBytes) : await doc.embedJpg(imageBytes);
  const page = doc.getPages()[0];
  const { width, height } = page.getSize();
  const scale = Math.min(1, (width - 96) / embedded.width);
  const w = embedded.width * scale;
  const h = embedded.height * scale;
  page.drawImage(embedded, { x: 48, y: height - h - 48, width: w, height: h });
  return doc.save();
}

export async function signPdf(bytes: ArrayBuffer, signaturePng: ArrayBuffer): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const embedded = await doc.embedPng(signaturePng);
  const page = doc.getPages()[0];
  const { width } = page.getSize();
  const scale = Math.min(1, 220 / embedded.width);
  page.drawImage(embedded, { x: width - 220 - 48, y: 48, width: embedded.width * scale, height: embedded.height * scale });
  return doc.save();
}

export type FormFieldInfo = { name: string; type: string };

export async function listFormFields(bytes: ArrayBuffer): Promise<FormFieldInfo[]> {
  const doc = await loadPdf(bytes);
  try {
    const form = doc.getForm();
    return form.getFields().map((field) => ({ name: field.getName(), type: field.constructor.name }));
  } catch {
    return [];
  }
}

export async function fillForm(bytes: ArrayBuffer, values: Record<string, string>): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const form = doc.getForm();
  for (const field of form.getFields()) {
    const value = values[field.getName()];
    if (value === undefined) continue;
    try {
      const anyField = field as unknown as { setText?: (v: string) => void; check?: () => void; uncheck?: () => void };
      if (typeof anyField.setText === "function") anyField.setText(value);
      else if (value.toLowerCase() === "true" && typeof anyField.check === "function") anyField.check();
      else if (value.toLowerCase() === "false" && typeof anyField.uncheck === "function") anyField.uncheck();
    } catch {
      // Ignore fields that can’t be set this way.
    }
  }
  form.updateFieldAppearances();
  return doc.save();
}

/** Adds the table on new pages at the end, so it never covers what's there. */
export async function insertTablePdf(bytes: ArrayBuffer, rows: string[][]): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const { width, height } = doc.getPages()[0].getSize();
  const plain = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const known = new Set(plain.getCharacterSet());
  const columns = Math.max(...rows.map((row) => row.length), 1);
  const columnWidth = (width - 96) / columns;
  let page = doc.addPage([width, height]);
  let y = height - 72;
  rows.forEach((row, rowIndex) => {
    if (y < 48) {
      page = doc.addPage([width, height]);
      y = height - 72;
    }
    const font = rowIndex === 0 ? bold : plain;
    for (let column = 0; column < columns; column += 1) {
      const x = 48 + column * columnWidth;
      page.drawRectangle({
        x,
        y: y - 6,
        width: columnWidth,
        height: 18,
        color: rowIndex === 0 ? rgb(0.92, 0.89, 0.84) : rgb(1, 1, 1),
        borderColor: rgb(0.3, 0.33, 0.31),
        borderWidth: 0.75,
      });
      // The standard fonts only write Western European characters.
      let text = [...(row[column] ?? "")].map((c) => (known.has(c.codePointAt(0)!) ? c : "?")).join("");
      while (text && font.widthOfTextAtSize(text, 11) > columnWidth - 8) text = text.slice(0, -1);
      page.drawText(text, { x: x + 4, y, size: 11, font, color: rgb(0.09, 0.13, 0.11) });
    }
    y -= 18;
  });
  return doc.save();
}
