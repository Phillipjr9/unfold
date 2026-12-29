"use client";

import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFRadioGroup,
  PDFTextField,
  degrees,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFImage,
} from "pdf-lib";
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
  try {
    return await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch {
    // The parser's own words ("Failed to parse PDF document (line:14 col:…)") mean nothing
    // to the person who picked the wrong file; say so plainly instead.
    throw new Error("That file doesn’t look like a PDF DocUnfold can open. It may be damaged, encrypted in a way DocUnfold can’t read, or in another format.");
  }
}

/** Text the standard fonts can write, with anything else shown as "?" rather than failing the page. */
function encodable(font: PDFFont, text: string): string {
  const known = new Set(font.getCharacterSet());
  return [...text].map((c) => (known.has(c.codePointAt(0)!) ? c : "?")).join("");
}

/** A JPG or PNG by its first bytes, whatever name or type the file arrived with. */
async function embedImage(doc: Awaited<ReturnType<typeof PDFDocument.create>>, bytes: ArrayBuffer): Promise<PDFImage> {
  const head = new Uint8Array(bytes.slice(0, 4));
  const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (isPng) return doc.embedPng(bytes);
  if (isJpeg) return doc.embedJpg(bytes);
  throw new Error("Add a JPG or PNG image.");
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
  let added = 0;
  for (const file of files) {
    const bytes = await readFileBuffer(file);
    let src: Awaited<ReturnType<typeof loadPdf>>;
    try {
      src = await loadPdf(bytes);
    } catch {
      throw new Error(`“${file.name}” doesn’t look like a PDF.`);
    }
    const copied = await out.copyPages(src, src.getPageIndices());
    for (const page of copied) out.addPage(page);
    added += copied.length;
  }
  if (added === 0) throw new Error("None of those files had any pages to merge.");
  return out.save();
}

export async function splitPdf(bytes: ArrayBuffer): Promise<Array<{ name: string; bytes: Uint8Array }>> {
  const src = await loadPdf(bytes);
  const indices = src.getPageIndices();
  if (indices.length === 0) throw new Error("That PDF has no pages.");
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
  if (keep.length === 0) throw new Error("No pages were selected.");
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
    // Fitted inside the new size, centred — never stretched to fill it, which
    // would pull every letter wider or taller than it was printed.
    const { width: sourceWidth, height: sourceHeight } = page.getSize();
    const fit = Math.min(width / sourceWidth, height / sourceHeight);
    const drawnWidth = sourceWidth * fit;
    const drawnHeight = sourceHeight * fit;
    const embedded = await out.embedPage(page);
    const newPage = out.addPage([width, height]);
    newPage.drawPage(embedded, {
      x: (width - drawnWidth) / 2,
      y: (height - drawnHeight) / 2,
      width: drawnWidth,
      height: drawnHeight,
    });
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
  const words = encodable(font, text);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    // Shrunk until the words fit the page: a long watermark at full size ran
    // off the edges and was never fully seen.
    let size = Math.min(64, Math.max(28, width / 10));
    while (size > 12 && font.widthOfTextAtSize(words, size) > width - 96) size -= 2;
    const textWidth = font.widthOfTextAtSize(words, size);
    page.drawText(words, {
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
  if (doc.getPageCount() === 0) throw new Error("That PDF has no pages.");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const size = 11;
  const lineHeight = 14;
  // Wrapped to the note's width, word by word; the note's own newlines start
  // new lines. At most four lines are kept, the last thinning out with "…"
  // (the standard font writes "…" as three dots of its own).
  const wrap = (raw: string, innerWidth: number): string[] => {
    const lines: string[] = [];
    for (const paragraph of encodable(font, raw).split("\n")) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && font.widthOfTextAtSize(candidate, size) > innerWidth) {
          lines.push(line);
          line = word;
        } else line = candidate;
      }
      lines.push(line);
    }
    const kept = lines.slice(0, 4);
    if (lines.length > 4) {
      let last = kept[3];
      while (last && font.widthOfTextAtSize(`${last}...`, size) > innerWidth) last = last.slice(0, -1);
      kept[3] = `${last}...`;
    }
    return kept.length ? kept : [""];
  };
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const boxWidth = Math.min(320, width - 48);
    const lines = wrap(text, boxWidth - 16);
    const boxHeight = lines.length * lineHeight + 14;
    page.drawRectangle({ x: 24, y: height - 24 - boxHeight, width: boxWidth, height: boxHeight, color: rgb(1, 0.95, 0.6), opacity: 0.9, borderColor: rgb(0.8, 0.6, 0.1), borderWidth: 1 });
    lines.forEach((line, index) => {
      page.drawText(line, { x: 32, y: height - 24 - 14 - index * lineHeight - size + 2, size, font, color: rgb(0.1, 0.1, 0.1) });
    });
  }
  return doc.save();
}

export async function addImageToPdf(bytes: ArrayBuffer, image: File): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const imageBytes = await readFileBuffer(image);
  const embedded = await embedImage(doc, imageBytes);
  const page = doc.getPages()[0];
  if (!page) throw new Error("That PDF has no pages.");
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
  if (!page) throw new Error("That PDF has no pages.");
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
    // By class, not by name: the names a minified bundle gives pdf-lib's
    // classes are not the ones it was written with, so `constructor.name`
    // would show the person gibberish in a production build.
    const typeOf = (field: ReturnType<typeof form.getFields>[number]): string =>
      field instanceof PDFTextField
        ? "Text"
        : field instanceof PDFCheckBox
          ? "Checkbox"
          : field instanceof PDFDropdown
            ? "Dropdown"
            : field instanceof PDFRadioGroup
              ? "Radio button"
              : "Field";
    return form.getFields().map((field) => ({ name: field.getName(), type: typeOf(field) }));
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
      const anyField = field as unknown as {
        setText?: (v: string) => void;
        select?: (v: string) => void;
        clear?: () => void;
        check?: () => void;
        uncheck?: () => void;
      };
      // Spreadsheet-shaped truth: yes, x, 1 and true tick; anything else —
      // including a blank cell — unticks, so a row can say "leave it empty".
      const truthy = ["true", "yes", "y", "x", "1", "on", "checked"].includes(value.trim().toLowerCase());
      if (typeof anyField.setText === "function") anyField.setText(value);
      else if (value.trim() === "" && typeof anyField.clear === "function") anyField.clear();
      else if (typeof anyField.select === "function") anyField.select(value);
      else if (typeof anyField.check === "function") {
        if (truthy) anyField.check();
        else anyField.uncheck?.();
      }
    } catch {
      // Ignore fields that can’t be set this way.
    }
  }
  form.updateFieldAppearances();
  return doc.save();
}

export type FormValue = {
  name: string;
  type: "Text" | "Checkbox" | "Dropdown" | "Radio button" | "Field";
  value: string;
  options: string[];
  required: boolean;
};

/** The answers already in a filled PDF, field by field — for extraction. */
export async function getFormValues(bytes: ArrayBuffer): Promise<FormValue[]> {
  const doc = await loadPdf(bytes);
  let form: ReturnType<PDFDocument["getForm"]>;
  try {
    form = doc.getForm();
  } catch {
    return [];
  }
  return form.getFields().map((field) => {
    const type: FormValue["type"] =
      field instanceof PDFTextField
        ? "Text"
        : field instanceof PDFCheckBox
          ? "Checkbox"
          : field instanceof PDFDropdown
            ? "Dropdown"
            : field instanceof PDFRadioGroup
              ? "Radio button"
              : "Field";
    let options: string[] = [];
    try {
      if (field instanceof PDFDropdown || field instanceof PDFRadioGroup) options = field.getOptions();
    } catch {
      options = [];
    }
    let value = "";
    try {
      if (field instanceof PDFTextField) value = field.getText() ?? "";
      else if (field instanceof PDFCheckBox) value = field.isChecked() ? "true" : "false";
      else if (field instanceof PDFDropdown) value = field.getSelected()[0] ?? "";
      else if (field instanceof PDFRadioGroup) value = field.getSelected() ?? "";
    } catch {
      value = "";
    }
    return { name: field.getName(), type, value, options, required: field.isRequired() };
  });
}

/**
 * The same PDF with every field emptied — how a filled form becomes a blank
 * template again, values and all.
 */
export async function clearFormValues(bytes: ArrayBuffer): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const form = doc.getForm();
  for (const field of form.getFields()) {
    try {
      const anyField = field as unknown as {
        setText?: (v: string) => void;
        clear?: () => void;
        uncheck?: () => void;
      };
      if (typeof anyField.setText === "function") anyField.setText("");
      else if (typeof anyField.clear === "function") anyField.clear();
      else anyField.uncheck?.();
    } catch {
      // A field that refuses to clear keeps its value; the rest still blank.
    }
  }
  try {
    form.updateFieldAppearances();
  } catch {
    // Appearances follow the (now empty) values in most readers regardless.
  }
  return doc.save();
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

}

/** Filled answers as a spreadsheet-shaped CSV: one row per field. */
export function formValuesToCsv(values: FormValue[]): string {
  const lines = ["field,type,required,value"];
  for (const entry of values) {
    lines.push([entry.name, entry.type, entry.required ? "yes" : "no", entry.value].map(csvCell).join(","));
  }
  return lines.join("\n");
}

export type ParsedCsv = {
  headers: string[];
  rows: Array<Record<string, string>>;
};

/**
 * A small CSV reader for bulk filling: quoted cells, escaped quotes and
 * CRLF endings, a leading byte-order mark. Headers are trimmed; blank
 * lines are skipped; a repeated header keeps its last column.
 */
export function parseCsv(text: string): ParsedCsv {
  const src = text.replace(/^\uFEFF/, "");
  const grid: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell === "") {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      grid.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    grid.push(row);
  }
  const lines = grid.filter((each) => each.some((value) => value.trim() !== ""));
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = lines[0].map((header, index) => header.trim() || `Column ${index + 1}`);
  const rows = lines.slice(1).map((values) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = (values[index] ?? "").trim();
    });
    return record;
  });
  return { headers, rows };
}

export type FormFieldDetail = {
  name: string;
  type: "Text" | "Checkbox" | "Dropdown" | "Radio button" | "Field";
  options: string[];
  required: boolean;
  /** Zero-based page the field is drawn on, where its widget says so. */
  page: number | null;
  /** Where the field is drawn, in PDF points from the page's bottom-left. */
  rect: { x: number; y: number; width: number; height: number } | null;
  pageSize: { width: number; height: number } | null;
};

/**
 * Every form field in a PDF, with (where the file carries them) the boxes the
 * fields are drawn in — so a filler can click the field on the page itself
 * instead of hunting through a list of names.
 */
export async function listFormFieldsDetailed(bytes: ArrayBuffer): Promise<FormFieldDetail[]> {
  const doc = await loadPdf(bytes);
  let form: ReturnType<PDFDocument["getForm"]>;
  try {
    form = doc.getForm();
  } catch {
    return [];
  }
  const pages = doc.getPages();
  const typeOf = (field: ReturnType<typeof form.getFields>[number]): FormFieldDetail["type"] =>
    field instanceof PDFTextField
      ? "Text"
      : field instanceof PDFCheckBox
        ? "Checkbox"
        : field instanceof PDFDropdown
          ? "Dropdown"
          : field instanceof PDFRadioGroup
            ? "Radio button"
            : "Field";
  return form.getFields().map((field) => {
    let options: string[] = [];
    try {
      if (field instanceof PDFDropdown || field instanceof PDFRadioGroup) options = field.getOptions();
    } catch {
      options = [];
    }
    let page: number | null = null;
    let rect: FormFieldDetail["rect"] = null;
    try {
      const widget = field.acroField.getWidgets()[0];
      if (widget) {
        rect = widget.getRectangle();
        const ref = widget.P();
        if (ref) {
          const at = pages.findIndex(
            (candidate) => candidate.ref.objectNumber === ref.objectNumber && candidate.ref.generationNumber === ref.generationNumber,
          );
          if (at >= 0) page = at;
        }
      }
    } catch {
      page = null;
      rect = null;
    }
    const size = page !== null ? pages[page].getSize() : null;
    return {
      name: field.getName(),
      type: typeOf(field),
      options,
      required: field.isRequired(),
      page,
      rect,
      pageSize: size ? { width: size.width, height: size.height } : null,
    };
  });
}

/** Page sizes in PDF points, for placing and locating form fields. */
export async function pdfPageSizes(bytes: ArrayBuffer): Promise<Array<{ width: number; height: number }>> {
  const doc = await loadPdf(bytes);
  return doc.getPages().map((page) => page.getSize());
}

export type NewFormField = {
  name: string;
  type: "text" | "checkbox" | "dropdown" | "date" | "signature";
  options?: string[];
  required?: boolean;
  /** Zero-based page to draw the field on. */
  page: number;
  /** The field's box, in PDF points from that page's bottom-left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * Turns a static PDF into a fillable one by drawing real AcroForm fields at
 * the boxes given. A "signature" field is a text field — it takes a typed
 * name in any reader, which is the kind of signing a fillable form can do
 * without a certificate.
 */
export async function createFillableForm(bytes: ArrayBuffer, fields: NewFormField[]): Promise<Uint8Array> {
  if (fields.length === 0) throw new Error("Place at least one field first.");
  const doc = await loadPdf(bytes);
  const form = doc.getForm();
  const pages = doc.getPages();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const used = new Set(form.getFields().map((field) => field.getName()));
  const uniqueName = (raw: string) => {
    const base = raw.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "field";
    let name = base;
    let suffix = 2;
    while (used.has(name)) {
      name = `${base}_${suffix}`;
      suffix += 1;
    }
    used.add(name);
    return name;
  };
  for (const spec of fields) {
    const page = pages[spec.page];
    if (!page) throw new Error("A field was placed on a page that doesn’t exist. Place it again.");
    const box = {
      x: spec.x,
      y: spec.y,
      width: Math.max(12, spec.width),
      height: Math.max(10, spec.height),
      borderColor: rgb(0.55, 0.6, 0.55),
      backgroundColor: rgb(0.98, 0.97, 0.94),
      textColor: rgb(0.09, 0.13, 0.11),
      borderWidth: 1,
      font,
    };
    const name = uniqueName(spec.name);
    if (spec.type === "checkbox") {
      const field = form.createCheckBox(name);
      if (spec.required) field.enableRequired();
      field.addToPage(page, box);
    } else if (spec.type === "dropdown") {
      const options = (spec.options ?? []).map((option) => option.trim()).filter(Boolean);
      const field = form.createDropdown(name);
      field.addOptions(options.length > 0 ? options : ["Option 1", "Option 2"]);
      if (spec.required) field.enableRequired();
      field.addToPage(page, box);
    } else {
      const field = form.createTextField(name);
      if (spec.required) field.enableRequired();
      field.addToPage(page, box);
    }
  }
  try {
    form.updateFieldAppearances(font);
  } catch {
    // The widgets already carry appearances from addToPage; a refusal here
    // should not lose the fields that were made.
  }
  return doc.save();
}

export type MarkupColor = [number, number, number];

export type MarkupSpec =
  | { kind: "highlight"; page: number; x: number; y: number; width: number; height: number }
  | { kind: "rect"; page: number; x: number; y: number; width: number; height: number; color: MarkupColor }
  | { kind: "pen"; page: number; points: Array<{ x: number; y: number }>; color: MarkupColor }
  | { kind: "arrow"; page: number; x1: number; y1: number; x2: number; y2: number; color: MarkupColor }
  | { kind: "note"; page: number; x: number; top: number; text: string };

/**
 * Draws markup — highlights, pen strokes, arrows, boxes and sticky notes —
 * onto the PDF's own pages as vector drawing, so the original text stays
 * selectable underneath. Coordinates are PDF points; boxes are measured
 * from the page's bottom-left, a note's `top` from its top edge.
 */
export async function markupPdf(bytes: ArrayBuffer, marks: MarkupSpec[]): Promise<Uint8Array> {
  if (marks.length === 0) throw new Error("Make at least one mark first.");
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const NL = String.fromCharCode(10);
  for (const mark of marks) {
    const page = pages[mark.page];
    if (!page) throw new Error("A mark was placed on a page that doesn’t exist. Place it again.");
    const { width: pageW, height: pageH } = page.getSize();
    if (mark.kind === "highlight") {
      page.drawRectangle({
        x: mark.x, y: mark.y, width: mark.width, height: mark.height,
        color: rgb(1, 0.92, 0.45), opacity: 0.45,
      });
    } else if (mark.kind === "rect") {
      page.drawRectangle({
        x: mark.x, y: mark.y, width: mark.width, height: mark.height,
        borderColor: rgb(...mark.color), borderWidth: 2, opacity: 0.9,
      });
    } else if (mark.kind === "pen") {
      const kept: Array<{ x: number; y: number }> = [];
      for (const point of mark.points) {
        const last = kept[kept.length - 1];
        if (!last || Math.hypot(point.x - last.x, point.y - last.y) > 1.5) kept.push(point);
      }
      if (kept.length === 1) {
        page.drawCircle({ x: kept[0].x, y: kept[0].y, size: 1.6, color: rgb(...mark.color), opacity: 0.9 });
      }
      for (let i = 1; i < kept.length; i += 1) {
        page.drawLine({
          start: kept[i - 1], end: kept[i],
          color: rgb(...mark.color), thickness: 2.4, opacity: 0.9,
        });
        page.drawCircle({ x: kept[i].x, y: kept[i].y, size: 1.2, color: rgb(...mark.color), opacity: 0.9 });
      }
    } else if (mark.kind === "arrow") {
      page.drawLine({
        start: { x: mark.x1, y: mark.y1 }, end: { x: mark.x2, y: mark.y2 },
        color: rgb(...mark.color), thickness: 2.4, opacity: 0.9,
      });
      const angle = Math.atan2(mark.y2 - mark.y1, mark.x2 - mark.x1);
      const head = 12;
      for (const spread of [Math.PI - 0.48, Math.PI + 0.48]) {
        const a = angle + spread;
        page.drawLine({
          start: { x: mark.x2, y: mark.y2 },
          end: { x: mark.x2 + head * Math.cos(a), y: mark.y2 + head * Math.sin(a) },
          color: rgb(...mark.color), thickness: 2.4, opacity: 0.9,
        });
      }
    } else {
      const size = 10.5;
      const lineHeight = 13.5;
      const boxWidth = Math.min(230, pageW - 32);
      const wrap = (raw: string) => {
        const out: string[] = [];
        for (const paragraph of encodable(font, raw).split(NL)) {
          let line = "";
          for (const word of paragraph.split(/\s+/).filter(Boolean)) {
            const candidate = line ? `${line} ${word}` : word;
            if (line && font.widthOfTextAtSize(candidate, size) > boxWidth - 16) {
              out.push(line);
              line = word;
            } else {
              line = candidate;
            }
          }
          if (line) out.push(line);
        }
        return out;
      };
      let lines = wrap(mark.text).slice(0, 5);
      if (wrap(mark.text).length > 5 && lines.length === 5) {
        let last = lines[4];
        while (last && font.widthOfTextAtSize(last + "...", size) > boxWidth - 16) last = last.slice(0, -1);
        lines[4] = last + "...";
      }
      if (lines.length === 0) lines = [""];
      const boxHeight = lines.length * lineHeight + 16;
      const x = Math.min(Math.max(12, mark.x), Math.max(12, pageW - boxWidth - 12));
      const y = Math.min(Math.max(12, pageH - mark.top - boxHeight), pageH - boxHeight - 12);
      page.drawRectangle({
        x, y, width: boxWidth, height: boxHeight,
        color: rgb(1, 0.97, 0.78), opacity: 0.96,
        borderColor: rgb(0.78, 0.62, 0.18), borderWidth: 1,
      });
      lines.forEach((line, index) => {
        page.drawText(line, {
          x: x + 8, y: y + boxHeight - 8 - (index + 1) * lineHeight + 3,
          size, font, color: rgb(0.16, 0.2, 0.13),
        });
      });
    }
  }
  return doc.save();
}

/** Adds the table on new pages at the end, so it never covers what's there. */
export async function insertTablePdf(bytes: ArrayBuffer, rows: string[][]): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const first = doc.getPages()[0];
  if (!first) throw new Error("That PDF has no pages.");
  const { width, height } = first.getSize();
  const plain = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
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
      let text = encodable(font, row[column] ?? "");
      while (text && font.widthOfTextAtSize(text, 11) > columnWidth - 8) text = text.slice(0, -1);
      page.drawText(text, { x: x + 4, y, size: 11, font, color: rgb(0.09, 0.13, 0.11) });
    }
    y -= 18;
  });
  return doc.save();
}
