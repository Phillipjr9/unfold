"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/Icon";
import { cn } from "@/lib/format";
import { TOOLS, toolHref, type ToolCategory, type ToolId } from "@/lib/tools/catalog";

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
                ? "border-butter bg-butter text-ink"
                : "border-white/15 text-paper/65 hover:border-white/40 hover:text-paper",
            )}
          >
            {name === "All" ? `All ${TOOLS.length}` : name}
          </button>
        ))}
      </div>

      <ul className="mt-6 grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        {tools.map((tool) => (
          <li key={tool.id}>
            <Link
              href={toolHref(tool.id)}
              className="hp-spot group flex h-full flex-col rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition-[border-color,transform] duration-200 hover:-translate-y-0.5 hover:border-white/30 sm:p-5"
            >
              <span className="flex items-center justify-between">
                {/* A thin light edge keeps the darker icons readable. */}
                <Icon name={tool.icon} size={44} className="drop-shadow-[0_0_1.5px_rgb(244_239_229/0.75)] transition-transform duration-200 group-hover:-rotate-6 group-hover:scale-110" />
                <Icon name="arrow-out.webp" size={18} className="opacity-0 transition-opacity group-hover:opacity-100" />
              </span>
              <span className="mt-4 text-[14px] font-semibold tracking-tight text-paper sm:text-[15px]">
                {tool.title}
              </span>
              <span className="mt-1 text-xs leading-5 text-paper/55">
                {tool.blurb}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
