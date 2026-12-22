import type { Metadata } from "next";
import { ToolsHub } from "@/components/tools/ToolsHub";

export const metadata: Metadata = {
  title: "PDF Tools",
  description:
    "Merge, split, compress, protect, sign, fill, OCR, and convert PDFs — plus Word, PowerPoint, Excel, JPG, and PNG tools — in one workspace.",
};

export default function ToolsPage() {
  return <ToolsHub />;
}
