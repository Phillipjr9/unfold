import type { SourceType } from "@/lib/types";

/** For file inputs. */
export const ACCEPTED_FILES = "application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png";

/** What the editor would open this file as, or null if it can't. */
export function sourceTypeOf(file: { name: string; type: string }): SourceType | null {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return "application/pdf";
  if (file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name)) return "image/jpeg";
  if (file.type === "image/png" || /\.png$/i.test(file.name)) return "image/png";
  return null;
}

/** A finished file, ready to download or share. */
export type NamedFile = { blob: Blob; name: string };

export function downloadFile({ blob, name }: NamedFile): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const FORMAT_ICONS: Record<string, string> = {
  pdf: "pdf", docx: "word", xlsx: "excel", pptx: "ppt", jpg: "jpg", jpeg: "jpg",
  png: "png", txt: "txt", md: "md", csv: "csv", zip: "zip",
};

/** The icon for a file's format, going by the name's ending. */
export function fileIcon(name: string): string {
  return `file-${FORMAT_ICONS[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "txt"}.svg`;
}
