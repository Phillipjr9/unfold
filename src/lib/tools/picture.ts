"use client";

/** Lets the PDF edits work on a JPEG or PNG: lay it on a page, edit that, draw it back. */
import { PDFDocument } from "pdf-lib";
import { decodePicture, drawBitmap } from "@/lib/image/import";
import { drawFirstPage } from "@/lib/pdf/import";

/** The longer side of the picture's page, so stamps and notes look the size they would on paper. */
const PAGE_POINTS = 792;

export async function editPicture(
  file: File,
  type: "image/jpeg" | "image/png",
  edit: (pdf: ArrayBuffer) => Promise<Uint8Array>,
): Promise<Blob> {
  // A PNG keeps its see-through parts; a JPEG has none.
  const paper = type === "image/png" ? "rgba(0,0,0,0)" : "#ffffff";
  const bitmap = await decodePicture(await file.arrayBuffer(), type);
  const upright = drawBitmap(bitmap, 1, paper); // as the camera meant it to be seen
  bitmap.close();

  const points = PAGE_POINTS / Math.max(upright.width, upright.height);
  const pdf = await PDFDocument.create();
  const data = upright.toDataURL(type, 0.98);
  const image = type === "image/png" ? await pdf.embedPng(data) : await pdf.embedJpg(data);
  const size: [number, number] = [upright.width * points, upright.height * points];
  pdf.addPage(size).drawImage(image, { x: 0, y: 0, width: size[0], height: size[1] });

  const edited = await edit((await pdf.save()).slice().buffer);
  const canvas = await drawFirstPage(edited.slice().buffer, 1 / points, paper);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.93));
  if (!blob) throw new Error("Your browser couldn’t save that picture.");
  return blob;
}
