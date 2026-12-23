"use client";

import type { PDFDocument, PDFObject } from "pdf-lib";

export type OriginalPdf = {
  document: PDFDocument;
  /** Source page indices that can be copied across exactly as they are. */
  copyable: Set<number>;
};

/**
 * Open the imported PDF and work out which of the wanted pages can be carried
 * over untouched, keeping their real text, fonts and vector art. Returns null,
 * or leaves a page out of `copyable`, when copying could change what the reader
 * sees; those pages are drawn from their rendered image instead.
 */
export async function openOriginal(
  source: ArrayBuffer,
  wanted: number[],
): Promise<OriginalPdf | null> {
  if (wanted.length === 0) return null;
  const { PDFArray, PDFDict, PDFDocument, PDFName } = await import("pdf-lib");

  try {
    // Loading throws for encrypted files, which pdf-lib can't decrypt.
    const document = await PDFDocument.load(source, { updateMetadata: false });
    // Hidden layers would reappear without the catalog entry that hides them.
    if (document.catalog.has(PDFName.of("OCProperties"))) return null;

    const copyable = new Set<number>();
    for (const index of new Set(wanted)) {
      const node = document.getPage(index).node;
      const annotations = node.lookupMaybe(PDFName.of("Annots"), PDFArray);
      const webLinks: PDFObject[] = [];
      let onlyLinks = true;

      for (let i = 0; annotations && i < annotations.size(); i += 1) {
        const annotation = annotations.lookupMaybe(i, PDFDict);
        // Form fields and comments depend on document-level data.
        if (annotation?.lookup(PDFName.of("Subtype")) !== PDFName.of("Link")) {
          onlyLinks = false;
          break;
        }
        const action = annotation.lookupMaybe(PDFName.of("A"), PDFDict);
        if (action?.lookup(PDFName.of("S")) === PDFName.of("URI")) {
          webLinks.push(annotations.get(i));
        }
      }
      if (!onlyLinks) continue;

      // Anything that points at another page would pull that page's content
      // into the new file, even if it was edited or deleted. Keep web links only.
      node.delete(PDFName.of("Annots"));
      if (webLinks.length > 0) {
        node.set(PDFName.of("Annots"), document.context.obj(webLinks));
      }
      node.delete(PDFName.of("AA"));
      node.delete(PDFName.of("B"));
      copyable.add(index);
    }

    return { document, copyable };
  } catch {
    return null;
  }
}
