"use client";

import { useEffect, useMemo, useState } from "react";
import { Brand } from "@/components/Brand";
import { Icon } from "@/components/Icon";
import { fileIcon } from "@/lib/files";
import { LIBRARY, libraryCssName } from "@/lib/fonts/library";
import { cn, formatBytes, timeAgo } from "@/lib/format";
import type { PageState, ProjectSummary } from "@/lib/types";

type OrgEntry = { folder: string; tags: string[] };

/**
 * Folders and tags per file, kept in this browser (localStorage), like the
 * workspace key itself: they organise this person's list without needing an
 * account or a database column, and they never leave the device.
 */
const ORG_KEY = "unfold-project-org-v1";

function loadOrg(): Record<string, OrgEntry> {
  try {
    if (typeof window === "undefined") return {};
    const parsed = JSON.parse(window.localStorage.getItem(ORG_KEY) ?? "{}") as Record<string, OrgEntry>;
    const clean: Record<string, OrgEntry> = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.folder === "string" && Array.isArray(entry.tags)) {
        clean[id] = { folder: entry.folder, tags: entry.tags.filter((tag) => typeof tag === "string").slice(0, 8) };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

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

  const [org, setOrg] = useState<Record<string, OrgEntry>>(loadOrg);
  const [query, setQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftFolder, setDraftFolder] = useState("");
  const [draftTags, setDraftTags] = useState("");

  useEffect(() => {
    try {
      window.localStorage.setItem(ORG_KEY, JSON.stringify(org));
    } catch {
      // A full or blocked localStorage keeps the organisation for this session only.
    }
  }, [org]);

  const folders = useMemo(() => {
    const known = new Set(projects.map((project) => project.id));
    const found = new Set<string>();
    for (const [id, entry] of Object.entries(org)) {
      if (known.has(id) && entry.folder) found.add(entry.folder);
    }
    return [...found].sort((a, b) => a.localeCompare(b));
  }, [org, projects]);

  const visible = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return projects.filter((project) => {
      const entry = org[project.id];
      const folder = entry?.folder ?? "";
      if (folderFilter === "unfiled" && folder !== "") return false;
      if (folderFilter.startsWith("folder:") && folder !== folderFilter.slice("folder:".length)) return false;
      if (tokens.length === 0) return true;
      const haystack = [project.title, project.fileName, folder, ...(entry?.tags ?? [])].join(" ").toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });
  }, [projects, org, query, folderFilter]);

  const folderCount = (value: string) =>
    value === "all"
      ? projects.length
      : projects.filter((project) => {
          const folder = org[project.id]?.folder ?? "";
          return value === "unfiled" ? folder === "" : folder === value.slice("folder:".length);
        }).length;

  const startEdit = (project: ProjectSummary) => {
    if (editingId === project.id) {
      setEditingId(null);
      return;
    }
    const entry = org[project.id];
    setEditingId(project.id);
    setDraftFolder(entry?.folder ?? "");
    setDraftTags((entry?.tags ?? []).join(", "));
  };

  const saveEdit = (id: string) => {
    const folder = draftFolder.trim().slice(0, 60);
    const tags = [...new Set(draftTags.split(",").map((tag) => tag.trim().slice(0, 24)).filter(Boolean))].slice(0, 8);
    setOrg((current) => {
      const next = { ...current };
      if (folder || tags.length > 0) next[id] = { folder, tags };
      else delete next[id];
      return next;
    });
    setEditingId(null);
  };

  const deleteWithOrg = (id: string) => {
    onDeleteProject(id);
    setOrg((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    if (editingId === id) setEditingId(null);
  };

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
            <Icon name="close.webp" size={18} />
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
            <Icon name="page-add.webp" size={18} />
            New file
          </button>
        </div>

        {projects.length > 0 ? (
          <div className="mt-3">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search files, folders, tags…"
              aria-label="Search your files"
              className="h-9 w-full rounded-xl border border-ink/15 bg-paper-3 px-3 text-[13px] text-ink outline-none placeholder:text-soft/70 focus:border-flame/50"
            />
            {folders.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[
                  { value: "all", label: "All" },
                  { value: "unfiled", label: "Unfiled" },
                  ...folders.map((folder) => ({ value: `folder:${folder}`, label: folder })),
                ].map((chip) => (
                  <button
                    key={chip.value}
                    type="button"
                    onClick={() => setFolderFilter(chip.value)}
                    aria-pressed={folderFilter === chip.value}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors",
                      folderFilter === chip.value
                        ? "bg-ink text-paper"
                        : "border border-ink/15 bg-paper-3 text-soft hover:border-ink/40 hover:text-ink",
                    )}
                  >
                    {chip.label}
                    <span className={folderFilter === chip.value ? "text-paper/50" : "text-soft/70"}>{folderCount(chip.value)}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {projects.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-ink/15 px-3 py-4 text-xs leading-5 text-soft">
            No files yet. Open a PDF or picture and it will appear here, ready
            to reopen later.
          </p>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {visible.length === 0 ? (
              <li className="rounded-xl border border-dashed border-ink/15 px-3 py-3 text-xs leading-5 text-soft">
                No files match{query.trim() ? ` “${query.trim()}”` : " this folder"}. Clear the search or pick another folder.
              </li>
            ) : null}
            {visible.map((project) => {
              const active = project.id === currentProjectId;
              const entry = org[project.id];
              return (
                <li key={project.id} className="relative">
                  <button
                    type="button"
                    onClick={() => onSelectProject(project.id)}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "block w-full rounded-xl px-2.5 py-2.5 pr-[4.5rem] text-left transition-colors",
                      active
                        ? "bg-ink text-paper"
                        : "text-ink hover:bg-paper-2/80",
                    )}
                  >
                    <span className="flex items-start gap-2.5">
                      <Icon name={fileIcon(project.fileName)} size={32} className="mt-0.5" />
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
                        {entry && (entry.folder || entry.tags.length > 0) ? (
                          <span className="mt-1.5 flex flex-wrap gap-1">
                            {entry.folder ? (
                              <span className={cn("rounded-full px-1.5 py-px text-[9.5px] font-medium", active ? "bg-butter text-ink" : "bg-ink/10 text-ink/70")}>
                                {entry.folder}
                              </span>
                            ) : null}
                            {entry.tags.map((tag) => (
                              <span
                                key={tag}
                                className={cn(
                                  "rounded-full px-1.5 py-px text-[9.5px]",
                                  active ? "bg-white/15 text-paper/80" : "border border-ink/12 text-soft",
                                )}
                              >
                                {tag}
                              </span>
                            ))}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(project)}
                    aria-label={`Organise ${project.title} into a folder or tags`}
                    title="Folder and tags"
                    aria-expanded={editingId === project.id}
                    className={cn(
                      "absolute right-10 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full transition-colors",
                      active
                        ? "text-paper/50 hover:bg-white/10 hover:text-butter"
                        : "text-soft/55 hover:bg-flame/10 hover:text-flame",
                    )}
                  >
                    <Icon name="folder.webp" size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteWithOrg(project.id)}
                    aria-label={`Delete ${project.title}`}
                    title="Delete file"
                    className={cn(
                      "absolute right-2 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full transition-colors",
                      active
                        ? "text-paper/50 hover:bg-white/10 hover:text-butter"
                        : "text-soft/55 hover:bg-flame/10 hover:text-flame",
                    )}
                  >
                    <Icon name="trash.webp" size={18} />
                  </button>
                  {editingId === project.id ? (
                    <div className="mt-1.5 space-y-2 rounded-xl border border-ink/10 bg-paper-3 p-3">
                      <label className="block">
                        <span className="text-[10.5px] font-medium text-soft">Folder</span>
                        <input
                          value={draftFolder}
                          onChange={(event) => setDraftFolder(event.target.value)}
                          placeholder="e.g. Contracts"
                          list="docunfold-folders"
                          className="mt-1 h-9 w-full rounded-lg border border-ink/15 bg-white px-2.5 text-[13px] text-ink outline-none focus:border-flame/50"
                        />
                      </label>
                      <datalist id="docunfold-folders">
                        {folders.map((folder) => (
                          <option key={folder} value={folder} />
                        ))}
                      </datalist>
                      <label className="block">
                        <span className="text-[10.5px] font-medium text-soft">Tags (comma separated)</span>
                        <input
                          value={draftTags}
                          onChange={(event) => setDraftTags(event.target.value)}
                          placeholder="tax, signed"
                          className="mt-1 h-9 w-full rounded-lg border border-ink/15 bg-white px-2.5 text-[13px] text-ink outline-none focus:border-flame/50"
                        />
                      </label>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex h-8 cursor-pointer items-center rounded-full border border-ink/15 bg-white px-3 text-[11.5px] font-medium text-ink transition-colors hover:border-ink/40"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => saveEdit(project.id)}
                          className="inline-flex h-8 cursor-pointer items-center rounded-full bg-ink px-3.5 text-[11.5px] font-semibold text-paper transition-colors hover:bg-flame"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : null}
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
              <Icon name="text.webp" size={16} />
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
                    <span
                      className="block truncate text-[13px] leading-5 text-ink"
                      style={{ fontFamily: `"${libraryCssName(family)}"` }}
                    >
                      {family.name}
                    </span>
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
                    <Icon name="trash.webp" size={18} />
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
          the trash icon beside a file to remove it. Folders and tags are kept in this browser.
        </p>
      </div>
    </div>
  );
}
