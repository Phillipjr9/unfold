"use client";

/**
 * Text recognition with Tesseract, served from this app (see
 * scripts/vendor-assets.mjs) so no page image goes to a third party.
 */
import type { Worker } from "tesseract.js";

export type OcrBox = { x0: number; y0: number; x1: number; y1: number };

export type OcrLine = {
  text: string;
  confidence: number;
  box: OcrBox;
  words: Array<{ text: string; confidence: number; box: OcrBox }>;
  /** Tesseract's paragraph number, to keep separate columns apart. */
  paragraph: number;
  /** How far the baseline drops per pixel to the right: a tilted scan. */
  slope: number;
};

export async function createOcrWorker(onProgress?: (status: string, progress: number) => void): Promise<Worker> {
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    workerPath: "/vendor/tesseract/worker.min.js",
    corePath: "/vendor/tesseract/core",
    langPath: "/vendor/tesseract/lang",
    logger: (message) => onProgress?.(message.status, message.progress),
  });
  // Pictures rarely say their resolution; without a figure Tesseract warns.
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, user_defined_dpi: "300" });
  return worker;
}

/** The lines of text in a picture, with word boxes in its pixels. */
export async function recognizeLines(worker: Worker, image: HTMLCanvasElement): Promise<OcrLine[]> {
  const { data } = await worker.recognize(image, {}, { blocks: true, text: false });
  const lines: OcrLine[] = [];
  let paragraph = 0;
  for (const block of data.blocks ?? []) {
    for (const group of block.paragraphs) {
      paragraph += 1;
      for (const line of group.lines) {
        const words = line.words
          .map((word) => ({ text: word.text.trim(), confidence: word.confidence, box: word.bbox }))
          .filter((word) => word.text);
        if (words.length === 0) continue;
        // Specks and texture read as very unsure lines; leave them as picture.
        // A line that passes keeps all its words, because editing repaints it whole.
        const text = words.map((word) => word.text).join(" ");
        const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
        const confidence = words.reduce((sum, word) => sum + word.confidence * word.text.length, 0) /
          words.reduce((sum, word) => sum + word.text.length, 0);
        if (letters === 0 || (letters < 3 && confidence < 75) || confidence < 50) continue;
        const { x0, y0, x1, y1 } = line.baseline;
        lines.push({
          text,
          confidence,
          paragraph,
          slope: x1 > x0 ? (y1 - y0) / (x1 - x0) : 0,
          words,
          box: {
            x0: Math.min(...words.map((word) => word.box.x0)),
            y0: Math.min(...words.map((word) => word.box.y0)),
            x1: Math.max(...words.map((word) => word.box.x1)),
            y1: Math.max(...words.map((word) => word.box.y1)),
          },
        });
      }
    }
  }
  return lines;
}
