"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowUpDown,
  ArrowUpRight,
  Combine,
  Eraser,
  FileCode2,
  FileImage,
  SquarePen,
  FileMinus2,
  FileOutput,
  FileSpreadsheet,
  FileText,
  FileType2,
  Hash,
  Image as ImageIcon,
  ImagePlus,
  Images,
  Lock,
  MessageSquareText,
  Minimize2,
  Presentation,
  RotateCw,
  Scaling,
  ScanText,
  Scissors,
  Share2,
  Signature,
  Stamp,
  Table2,
  TextCursorInput,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/format";
import { TOOLS, toolHref, type ToolCategory, type ToolId } from "@/lib/tools/catalog";

const ICONS: Record<ToolId, LucideIcon> = {
  editimage: SquarePen,
  merge: Combine,
  split: Scissors,
  extract: FileOutput,
  remove: FileMinus2,
  rearrange: ArrowUpDown,
  rotate: RotateCw,
  resize: Scaling,
  compress: Minimize2,
  protect: Lock,
  pagenumbers: Hash,
  watermark: Stamp,
  removewatermark: Eraser,
  annotate: MessageSquareText,
  addimage: ImagePlus,
  table: Table2,
  esign: Signature,
  fillform: TextCursorInput,
  ocr: ScanText,
  pdf2word: FileType2,
  pdf2txt: FileText,
  pdf2md: FileCode2,
  pdf2csv: FileSpreadsheet,
  pdf2ppt: Presentation,
  pdf2jpg: FileImage,
  pdf2png: ImageIcon,
  word2pdf: FileType2,
  ppt2pdf: Presentation,
  excel2pdf: FileSpreadsheet,
  jpg2pdf: Images,
  png2pdf: Images,
  share: Share2,
};

const ESSENTIALS: ToolId[] = [
  "editimage",
  "merge",
  "split",
  "compress",
  "esign",
  "pdf2word",
  "word2pdf",
  "jpg2pdf",
];

const TABS: Array<"Essentials" | "All" | Exclude<ToolCategory, "Share">> = [
  "Essentials",
  "Organize",
  "Optimize",
  "Annotate",
  "Sign",
  "Convert",
  "All",
];

export function ToolExplorer() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Essentials");

  const tools =
    tab === "All"
      ? TOOLS
      : tab === "Essentials"
        ? ESSENTIALS.flatMap((id) => TOOLS.filter((tool) => tool.id === id))
        : TOOLS.filter((tool) => tool.category === tab);

  return (
    <div>
      <div
        role="group"
        aria-label="Tool categories"
        className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 pb-1 sm:mx-0 sm:flex-wrap sm:px-0"
      >
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
            className={cn(
              "flex-none cursor-pointer rounded-full border px-4 py-2 text-[13px] font-medium transition-colors",
              tab === name
                ? "border-ink bg-ink text-paper"
                : "border-ink/15 text-soft hover:border-ink/40 hover:text-ink",
            )}
          >
            {name === "All" ? `All ${TOOLS.length}` : name}
          </button>
        ))}
      </div>

      <ul className="mt-6 grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        {tools.map((tool) => {
          const Icon = ICONS[tool.id];
          return (
            <li key={tool.id}>
              <Link
                href={toolHref(tool.id)}
                className="hp-spot group flex h-full flex-col rounded-2xl border border-ink/10 bg-paper-3 p-4 transition-[border-color,transform] duration-200 hover:-translate-y-0.5 hover:border-ink/35 sm:p-5"
              >
                <span className="flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-butter transition-colors group-hover:bg-flame group-hover:text-white">
                    <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <ArrowUpRight
                    className="h-4 w-4 text-soft opacity-0 transition-opacity group-hover:opacity-100"
                    aria-hidden="true"
                  />
                </span>
                <span className="mt-4 text-[14px] font-semibold tracking-tight text-ink sm:text-[15px]">
                  {tool.title}
                </span>
                <span className="mt-1 text-xs leading-5 text-soft">
                  {tool.blurb}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
