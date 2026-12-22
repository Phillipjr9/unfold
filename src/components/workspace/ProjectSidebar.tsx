"use client";

import { FileText, Plus, Trash2, X } from "lucide-react";
import { Brand } from "@/components/Brand";
import { LIBRARY } from "@/lib/fonts/library";
import { cn, formatBytes, timeAgo } from "@/lib/format";
import type { PageState, ProjectSummary } from "@/lib/types";

export type ProjectSidebarProps = {
  projects: ProjectSummary[];
  currentProjectId: string | null;
  pages: PageState[];
  activePageId: string | null;
  pageImages: Record<number, string>;
  onSelectProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onNewFile: () => void;
  onSelectPage: (pageId: string) => void;
  onAddFont: () => void;
  onRemoveFont: (id: string, name: string) => void;
  onClose?: () => void;
  disabled?: boolean;
  /** The site has no database, so documents are saved in this browser. */
  inBrowser?: boolean;
};

export function ProjectSidebar({
  projects,
  currentProjectId,
  pages,
  activePageId,
  pageImages,
  onSelectProject,
  onDeleteProject,
  onNewFile,
  onSelectPage,
  onAddFont,
  onRemoveFont,
  onClose,
  disabled = false,
  inBrowser = false,
}: ProjectSidebarProps) {
  const hasPages = Boolean(currentProjectId) && pages.length > 0;
  const userFonts = LIBRARY.filter((family) => family.files);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {onClose ? (
        <div className="flex items-center justify-between border-b border-ink/10 px-4 py-3 lg:hidden">
          <Brand compact />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close files and pages"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-ink/12 bg-paper-3 text-ink transition-colors hover:border-ink/30"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-soft">
            Your files
          </h2>
          <button
            type="button"
            onClick={onNewFile}
            disabled={disabled}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-ink px-3 text-[11.5px] font-semibold text-paper transition-colors hover:bg-flame disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New file
          </button>
        </div>

        {projects.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-ink/15 px-3 py-4 text-xs leading-5 text-soft">
            No files yet. Open a PDF or picture and it will appear here, ready
            to reopen later.
          </p>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {projects.map((project) => {
              const active = project.id === currentProjectId;
              return (
                <li key={project.id} className="relative">
                  <button
                    type="button"
                    onClick={() => onSelectProject(project.id)}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "block w-full rounded-xl px-2.5 py-2.5 pr-9 text-left transition-colors",
                      active
                        ? "bg-ink text-paper"
                        : "text-ink hover:bg-paper-2/80",
                    )}
                  >
                    <span className="flex items-start gap-2.5">
                      <span
                        className={cn(
                          "mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-[9px] border",
                          active
                            ? "border-white/10 bg-white/[0.06] text-butter"
                            : "border-ink/10 bg-paper-3 text-flame",
                        )}
                      >
                        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-serif text-[15px] leading-5">
                          {project.title}
                        </span>
                        <span
                          className={cn(
                            "mt-0.5 block truncate text-[10.5px]",
                            active ? "text-paper/55" : "text-soft",
                          )}
                        >
                          {project.pageCount}{" "}
                          {project.pageCount === 1 ? "page" : "pages"} ·{" "}
                          {formatBytes(project.fileSize)} ·{" "}
                          {timeAgo(project.updatedAt)}
                        </span>
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteProject(project.id)}
                    aria-label={`Delete ${project.title}`}
                    title="Delete file"
                    className={cn(
                      "absolute right-2 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full transition-colors",
                      active
                        ? "text-paper/50 hover:bg-white/10 hover:text-butter"
                        : "text-soft/55 hover:bg-flame/10 hover:text-flame",
                    )}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {hasPages ? (
          <div className="mt-7">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-soft">
                Pages
              </h2>
              <span className="text-[10.5px] text-soft">
                {pages.length} {pages.length === 1 ? "page" : "pages"}
              </span>
            </div>
            <ol className="mt-3 space-y-2">
              {pages.map((page, index) => {
                const active = page.id === activePageId;
                const image =
                  page.sourcePageIndex !== null
                    ? pageImages[page.sourcePageIndex]
                    : undefined;
                const edited = page.blocks.filter(
                  (block) => block.isNew || block.edited,
                ).length;
                const snippet =
                  page.blocks.find((block) => block.text.trim().length > 0)?.text ??
                  "";

                return (
                  <li key={page.id}>
                    <button
                      type="button"
                      onClick={() => onSelectPage(page.id)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition-colors",
                        active
                          ? "border-flame/45 bg-flame/[0.07]"
                          : "border-transparent hover:border-ink/10 hover:bg-paper-2/70",
                      )}
                    >
                      <span className="flex h-[62px] w-[46px] flex-none items-center justify-center overflow-hidden rounded-[3px] border border-ink/10 bg-paper-2 shadow-sm">
                        {image ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={image}
                            alt=""
                            draggable={false}
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <span className="h-full w-full bg-paper-3" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            "block font-mono text-[10px] uppercase tracking-[0.16em]",
                            active ? "text-flame" : "text-soft",
                          )}
                        >
                          Page {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="mt-1 block truncate text-xs text-ink/80">
                          {snippet.trim() ? snippet.trim() : "Blank page"}
                        </span>
                        {edited > 0 ? (
                          <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-flame/10 px-1.5 py-0.5 text-[10px] font-medium text-flame">
                            {edited} edited
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : null}

        <div className="mt-7">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-soft">
              Your fonts
            </h2>
            <button
              type="button"
              onClick={onAddFont}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-ink/15 bg-paper-3 px-3 text-[11.5px] font-semibold text-ink transition-colors hover:border-flame/45"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add font
            </button>
          </div>
          {userFonts.length === 0 ? (
            <p className="mt-3 text-[11px] leading-[1.55] text-soft">
              Add a .ttf, .otf, or .woff file you’re licensed to use. It stays in
              this browser.
            </p>
          ) : (
            <ul className="mt-3 space-y-1">
              {userFonts.map((family) => (
                <li
                  key={family.id}
                  className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-paper-2/80"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-xs text-ink">{family.name}</span>
                    <span className="block text-[10.5px] text-soft">
                      {family.styles
                        .map((style) => `${style.startsWith("7") ? "Bold" : "Regular"}${style.endsWith("i") ? " italic" : ""}`)
                        .join(", ")}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveFont(family.id, family.name)}
                    aria-label={`Remove font ${family.name}`}
                    title="Remove font"
                    className="inline-flex h-7 w-7 flex-none items-center justify-center rounded-full text-soft/55 transition-colors hover:bg-flame/10 hover:text-flame"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="hidden shrink-0 border-t border-ink/10 px-4 py-3 lg:block">
        <p className="text-[11px] leading-[1.55] text-soft">
          Edits save automatically {inBrowser ? "in this browser" : "to your private workspace"}. Use
          the trash icon beside a file to remove it.
        </p>
      </div>
    </div>
  );
}
