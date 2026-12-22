"use client";

const INK: [number, number, number] = [23, 33, 28];
const SOFT_INK: [number, number, number] = [83, 94, 88];
const ACCENT: [number, number, number] = [178, 70, 38];
const MUTED: [number, number, number] = [126, 134, 128];
const RULE: [number, number, number] = [213, 204, 189];

type TextBlockOptions = {
  font: "times" | "helvetica";
  style: "normal" | "bold" | "italic" | "bolditalic";
  size: number;
  color: [number, number, number];
  width?: number;
  lineHeight?: number;
};

type SampleDoc = {
  setFont: (font: string, style: string) => void;
  setFontSize: (size: number) => void;
  setTextColor: (r: number, g: number, b: number) => void;
  setDrawColor: (r: number, g: number, b: number) => void;
  setLineWidth: (width: number) => void;
  line: (x1: number, y1: number, x2: number, y2: number) => void;
  text: (
    text: string | string[],
    x: number,
    y: number,
    options?: { maxWidth?: number; align?: string; lineHeightFactor?: number },
  ) => void;
  splitTextToSize: (text: string, width: number) => string[];
  addPage: () => void;
  output: (type: "arraybuffer") => ArrayBuffer;
};

function write(
  doc: SampleDoc,
  text: string,
  x: number,
  y: number,
  options: TextBlockOptions,
): number {
  doc.setFont(options.font, options.style);
  doc.setFontSize(options.size);
  doc.setTextColor(...options.color);
  const lineHeight = options.lineHeight ?? 1.32;
  if (options.width) {
    const lines = doc.splitTextToSize(text, options.width);
    doc.text(lines, x, y, { lineHeightFactor: lineHeight });
    return y + lines.length * options.size * lineHeight;
  }
  doc.text(text, x, y);
  return y + options.size * lineHeight;
}

function writeRight(
  doc: SampleDoc,
  text: string,
  x: number,
  y: number,
  options: TextBlockOptions,
): void {
  doc.setFont(options.font, options.style);
  doc.setFontSize(options.size);
  doc.setTextColor(...options.color);
  doc.text(text, x, y, { align: "right" });
}

function footer(doc: SampleDoc, pageNumber: number): void {
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.6);
  doc.line(56, 736, 556, 736);
  write(doc, "Northwind Studio · Q3 launch brief", 56, 752, {
    font: "helvetica",
    style: "normal",
    size: 8.2,
    color: MUTED,
  });
  writeRight(doc, `0${pageNumber}`, 556, 752, {
    font: "helvetica",
    style: "normal",
    size: 8.2,
    color: MUTED,
  });
}

/**
 * Builds a small, real two-page PDF in the browser so a first-time visitor can
 * try the whole workflow without finding a file first.
 */
export async function buildSamplePdf(): Promise<ArrayBuffer> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({
    unit: "pt",
    format: "letter",
    compress: true,
  }) as unknown as SampleDoc;

  // Page one ---------------------------------------------------------------
  write(doc, "NORTHWIND STUDIO  /  INTERNAL NOTE", 56, 64, {
    font: "helvetica",
    style: "bold",
    size: 8.2,
    color: ACCENT,
  });
  write(doc, "A calmer way to ship", 56, 106, {
    font: "times",
    style: "bold",
    size: 28,
    color: INK,
  });
  write(doc, "the Atlas update", 56, 138, {
    font: "times",
    style: "bold",
    size: 28,
    color: INK,
  });
  let y = write(
    doc,
    "A short brief on what changes, what stays the same, and what we need from each other before launch.",
    56,
    170,
    {
      font: "helvetica",
      style: "normal",
      size: 11.5,
      color: SOFT_INK,
      width: 455,
      lineHeight: 1.38,
    },
  );

  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.8);
  doc.line(56, y + 14, 556, y + 14);

  let cursor = y + 54;
  cursor = write(doc, "Where we are", 56, cursor, {
    font: "times",
    style: "bold",
    size: 15.5,
    color: INK,
  });
  cursor += 12;
  cursor = write(
    doc,
    "The Atlas update is in good shape. The core workflow has been in the hands of twelve pilot teams for three weeks, and the feedback has been steady and useful. A number of small rough edges remain in onboarding, but none of them block the launch. We are now at the point where more polish in private will help less than a wider release.",
    56,
    cursor,
    {
      font: "times",
      style: "normal",
      size: 11.4,
      color: INK,
      width: 500,
      lineHeight: 1.46,
    },
  );

  cursor += 36;
  cursor = write(doc, "What changes now", 56, cursor, {
    font: "times",
    style: "bold",
    size: 15.5,
    color: INK,
  });
  cursor += 14;
  const bullets = [
    "• New accounts will start with a guided three-step setup instead of an empty dashboard.",
    "• The weekly summary will arrive on Monday morning, using the same plain layout as this note.",
    "• Pilot teams will keep their existing workspaces, saved views, and sharing settings.",
    "• Pricing stays unchanged for at least two quarters, and annual plans keep their current rate.",
  ];
  for (const bullet of bullets) {
    cursor = write(doc, bullet, 60, cursor, {
      font: "helvetica",
      style: "normal",
      size: 10.8,
      color: INK,
      width: 474,
      lineHeight: 1.38,
    });
    cursor += 7;
  }

  footer(doc, 1);

  // Page two ---------------------------------------------------------------
  doc.addPage();
  let chapter = 72;
  chapter = write(doc, "A note to the team", 56, chapter, {
    font: "times",
    style: "bold",
    size: 23,
    color: INK,
  });
  chapter += 22;
  chapter = write(
    doc,
    "Thank you for the care you have put into this release. We moved the date once, and it was the right call. The product is clearer because of it. For the next two weeks, I would like us to protect the quiet around launch: fewer status meetings, faster written decisions, and one shared place where the truth lives.",
    56,
    chapter,
    {
      font: "times",
      style: "normal",
      size: 11.4,
      color: INK,
      width: 500,
      lineHeight: 1.46,
    },
  );

  chapter += 34;
  chapter = write(doc, "The numbers that matter", 56, chapter, {
    font: "times",
    style: "bold",
    size: 15.5,
    color: INK,
  });
  chapter += 12;
  chapter = write(
    doc,
    "During the pilot, teams completed setup in an average of fourteen minutes, which is forty per cent faster than the previous flow. Seven of the twelve teams invited a second colleague within the first week. Support requests related to navigation fell from twelve a week to four. These are small numbers, but they all point in the same direction.",
    56,
    chapter,
    {
      font: "times",
      style: "normal",
      size: 11.4,
      color: INK,
      width: 500,
      lineHeight: 1.46,
    },
  );

  chapter += 34;
  chapter = write(doc, "What we need from you", 56, chapter, {
    font: "times",
    style: "bold",
    size: 15.5,
    color: INK,
  });
  chapter += 14;
  const asks = [
    "• If you spot a rough edge in the release notes, leave a comment before Wednesday at noon.",
    "• If you are on call during launch week, confirm your backup by Friday so the rota is honest.",
    "• If a customer asks for a promise we have not made, say that you will follow up, and then follow up.",
  ];
  for (const ask of asks) {
    chapter = write(doc, ask, 60, chapter, {
      font: "helvetica",
      style: "normal",
      size: 10.8,
      color: INK,
      width: 474,
      lineHeight: 1.38,
    });
    chapter += 7;
  }

  chapter += 26;
  write(
    doc,
    "We will share a one-page recap on Monday afternoon. Until then, keep the work small, ask early, and write things down.",
    56,
    chapter,
    {
      font: "times",
      style: "italic",
      size: 11.4,
      color: SOFT_INK,
      width: 490,
      lineHeight: 1.46,
    },
  );

  footer(doc, 2);

  return doc.output("arraybuffer");
}
