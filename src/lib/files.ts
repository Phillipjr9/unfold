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
