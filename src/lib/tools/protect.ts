/**
 * Password protection, via the maintained @cantoo/pdf-lib fork — upstream
 * pdf-lib can read encrypted files but cannot write encryption. Everything
 * happens in the browser; a password never leaves the device.
 *
 * Decryption loads the document with its password (which correctly refuses
 * a wrong one) and copies its pages into a fresh file: the fork re-stamps
 * encryption from its parser snapshot on save, and a page copy is the
 * reliable way out. The copy keeps all page content and text; fillable
 * form fields are not carried over, and the UI says so.
 */
export async function protectPdf(bytes: ArrayBuffer, password: string): Promise<Uint8Array> {
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  let doc: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    doc = await PDFDocument.load(bytes);
  } catch {
    throw new Error("That PDF is already password-protected. Remove its password first (you’ll need the current one).");
  }
  doc.encrypt({ userPassword: password, ownerPassword: password });
  return doc.save();
}

export async function unprotectPdf(bytes: ArrayBuffer, password: string): Promise<Uint8Array> {
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  let opened: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    opened = await PDFDocument.load(bytes, { password });
  } catch {
    throw new Error("That password didn’t unlock this PDF. Check it and try again — an empty password is worth trying for older files.");
  }
  const fresh = await PDFDocument.create();
  const title = opened.getTitle();
  if (title) fresh.setTitle(title);
  const pages = await fresh.copyPages(opened, opened.getPageIndices());
  for (const page of pages) fresh.addPage(page);
  return fresh.save();
}
