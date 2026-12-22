/**
 * Hands a PDF from one page to the next: homepage to workspace, or workspace to
 * the OCR tool. It is held in memory only, so it survives the client-side
 * navigation but never a reload.
 */
let pending: File | null = null;

export function setPendingPdf(file: File): void {
  pending = file;
}

export function takePendingPdf(): File | null {
  const file = pending;
  pending = null;
  return file;
}
