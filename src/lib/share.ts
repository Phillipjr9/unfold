"use client";

/**
 * Handing a finished file straight to another app, with nothing saved to the
 * device and nothing uploaded by this site. Browsers do this through the Web
 * Share API: the system's share menu lists the apps that take the file.
 */
import type { NamedFile } from "@/lib/files";
import { fileStem } from "@/lib/format";
import { drawPageImages } from "@/lib/pdf/import";

/** Chrome and Edge hand over at most this many files at once. */
export const MAX_SHARED_FILES = 10;
/** And at most this much. */
const MAX_SHARED_BYTES = 50 * 1024 * 1024;
/** They also say yes to any file, then refuse most kinds, so keep their list here. */
const CHROMIUM_KINDS = /\.(pdf|jpe?g|png|txt|csv)$/i;
/** The longer side of a page shared as a picture, in pixels. */
const PICTURE_EDGE = 2048;

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  txt: "text/plain",
  csv: "text/csv",
};

export type ShareBlocker = "browser" | "kind" | "size";

function asFile({ blob, name }: NamedFile): File {
  // The bare type: one with parameters ("text/plain;charset=utf-8") is refused.
  const type = TYPES[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? blob.type;
  return new File([blob], name, { type });
}

/** Why these files can't go to the share menu, or null if they can. */
export function shareBlocker(files: NamedFile[]): ShareBlocker | null {
  if (!navigator.share || !navigator.canShare) return "browser";
  if ("userAgentData" in navigator) {
    if (!files.every((file) => CHROMIUM_KINDS.test(file.name))) return "kind";
    if (files.reduce((sum, file) => sum + file.blob.size, 0) > MAX_SHARED_BYTES) return "size";
  }
  return navigator.canShare({ files: files.map(asFile) }) ? null : "browser";
}

/** Opens the share menu. Call it straight from a click, or browsers refuse. */
export async function shareFiles(files: NamedFile[]): Promise<void> {
  try {
    await navigator.share({ files: files.map(asFile) });
  } catch (error) {
    // Closing the menu without choosing isn't a failure.
    if (error instanceof DOMException && error.name === "AbortError") return;
    throw new Error("The browser wouldn’t share that. Download it instead.");
  }
}

/** A PDF's pages as JPEGs, for the places that take pictures but not PDFs. */
export async function pdfToPictures(pdf: NamedFile): Promise<{ files: NamedFile[]; pages: number }> {
  const { images, pages } = await drawPageImages(await pdf.blob.arrayBuffer(), MAX_SHARED_FILES, PICTURE_EDGE);
  const stem = fileStem(pdf.name);
  const files = images.map((blob, index) => ({ blob, name: pages === 1 ? `${stem}.jpg` : `${stem}-page-${index + 1}.jpg` }));
  return { files, pages };
}

export function canCopyPicture(): boolean {
  return typeof ClipboardItem !== "undefined" && Boolean(navigator.clipboard?.write);
}

/** The clipboard only takes PNG. */
async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new Error("Your browser couldn’t convert that picture.");
  return png;
}

export function copyPicture(blob: Blob): Promise<void> {
  // Handing over a promise keeps the write inside the click while converting.
  return navigator.clipboard.write([new ClipboardItem({ "image/png": toPng(blob) })]);
}
