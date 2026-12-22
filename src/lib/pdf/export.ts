"use client";

import type { Paragraph as DocxParagraph } from "docx";
import {
  clamp,
  fileStem,
  getDocxFontName,
  getPdfFontName,
  normalizeHexColor,
} from "@/lib/format";
import type { PageState, TextBlock } from "@/lib/types";

export type ExportFormat = "pdf" | "docx" | "md" | "txt";

export type ExportInput = {
  pages: PageState[];
  images: Record<number, string>;
  title: string;
  format: ExportFormat;
};

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = normalizeHexColor(hex, "#17211c").slice(1);
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ];
}

function jsPdfFontStyle(block: Pick<TextBlock, "bold" | "italic">): string {
  if (block.bold && block.italic) return "bolditalic";
  if (block.bold) return "bold";
  if (block.italic) return "italic";
  return "normal";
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
// PDF: keep the original page as a raster underlay and repaint only the blocks
// that changed. Unedited text is untouched, so the page keeps its layout.
// ---------------------------------------------------------------------------

async function exportPdf(input: ExportInput): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const pages = input.pages;
  if (pages.length === 0) throw new Error("There are no pages to export.");

  const first = pages[0];
  const doc = new jsPDF({
    orientation: first.width > first.height ? "landscape" : "portrait",
    unit: "pt",
    format: [first.width, first.height],
    compress: true,
  });

  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    if (index > 0) {
      doc.addPage(
        [page.width, page.height],
        page.width > page.height ? "landscape" : "portrait",
      );
    }

    if (page.sourcePageIndex !== null) {
      const image = input.images[page.sourcePageIndex];
      if (!image) {
        throw new Error(
          `The background for page ${index + 1} isn’t ready yet. Give it a second and try again.`,
        );
      }
      doc.addImage(image, "JPEG", 0, 0, page.width, page.height, undefined, "FAST");
    } else {
      const [r, g, b] = hexToRgb(page.background);
      doc.setFillColor(r, g, b);
      doc.rect(0, 0, page.width, page.height, "F");
    }

    for (const block of page.blocks) {
      if (!block.isNew && !block.edited) continue;
      const text = block.text.trim();
      if (!text && block.isNew) continue;

      const fontSize = clamp(block.fontSize, 4, 300);
      const fontName = getPdfFontName(block.fontFamily, block.fontName);
      const style = jsPdfFontStyle(block);
      const width = clamp(block.width, 8, page.width);
      doc.setFont(fontName, style);
      doc.setFontSize(fontSize);
      const lines = text
        ? (doc.splitTextToSize(text, width) as string[])
        : [];
      const lineHeight = clamp(block.lineHeight, 1, 2.4);
      const x =
        block.align === "center"
          ? block.x + width / 2
          : block.align === "right"
            ? block.x + width
            : block.x;

      if (!block.isNew) {
        // Paint over the original text with the sampled page colour before
        // writing the replacement. An empty replacement acts as a deletion.
        const [br, bg, bb] = hexToRgb(block.background);
        const paintedHeight = Math.max(
          block.height,
          lines.length * fontSize * lineHeight,
        );
        doc.setFillColor(br, bg, bb);
        doc.rect(block.x - 1, block.y - 1, width + 2, paintedHeight + 2.5, "F");
      }

      if (lines.length === 0) continue;

      const [tr, tg, tb] = hexToRgb(block.color);
      doc.setTextColor(tr, tg, tb);
      doc.text(lines, x, block.y, {
        align: block.align,
        baseline: "top",
        lineHeightFactor: lineHeight,
      });
    }
  }

  downloadBlob(doc.output("blob"), exportFilename(input.title, "pdf", "-edited"));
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

async function exportDocx(input: ExportInput): Promise<void> {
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
  downloadBlob(blob, exportFilename(input.title, "docx"));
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

function exportMarkdown(input: ExportInput): void {
  const bodySize = weightedBodySize(input.pages);
  const pageChunks = input.pages.map((page) =>
    page.blocks
      .map((block) => blockToMarkdown(block, bodySize))
      .filter(Boolean)
      .join("\n\n"),
  );
  const content = pageChunks.filter(Boolean).join("\n\n---\n\n").trim();
  downloadBlob(
    new Blob([content ? `${content}\n` : ""], {
      type: "text/markdown;charset=utf-8",
    }),
    exportFilename(input.title, "md"),
  );
}

function exportTxt(input: ExportInput): void {
  const pageChunks = input.pages.map((page) =>
    page.blocks
      .map((block) => block.text.trim())
      .filter(Boolean)
      .join("\n\n"),
  );
  const content = pageChunks.filter(Boolean).join("\n\n").trim();
  downloadBlob(
    new Blob([content ? `${content}\n` : ""], {
      type: "text/plain;charset=utf-8",
    }),
    exportFilename(input.title, "txt"),
  );
}

export async function exportDocument(input: ExportInput): Promise<void> {
  switch (input.format) {
    case "pdf":
      await exportPdf(input);
      return;
    case "docx":
      await exportDocx(input);
      return;
    case "md":
      exportMarkdown(input);
      return;
    case "txt":
      exportTxt(input);
      return;
    default:
      throw new Error("Unsupported export format.");
  }
}
