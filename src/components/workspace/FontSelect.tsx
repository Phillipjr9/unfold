"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/format";
import { Icon } from "@/components/Icon";

export type FontOption = {
  value: string;
  label: string;
  /** A CSS font-family stack this name is written in, where the face is known. */
  cssFamily?: string;
  weight?: number;
  italic?: boolean;
};

export type FontGroup = { label: string; options: FontOption[] };

/**
 * Choosing a font by name alone is guessing: each name here is written in the
 * font it names, so the choice can be made by eye. Library faces are already
 * registered and download only when a row actually shows them.
 */
export function FontSelect({
  value,
  label,
  cssFamily,
  groups,
  onChange,
}: {
  value: string;
  /** The chosen font's name, as the closed control shows it. */
  label: string;
  cssFamily?: string;
  groups: FontGroup[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const visible = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return groups
      .map((group) => ({
        label: group.label,
        options: wanted ? group.options.filter((option) => option.label.toLowerCase().includes(wanted)) : group.options,
      }))
      .filter((group) => group.options.length > 0);
  }, [groups, query]);
  const flat = useMemo(() => visible.flatMap((group) => group.options), [visible]);
  const current = Math.min(active, Math.max(0, flat.length - 1));

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, current]);

  const toggle = () => {
    if (!open) {
      setQuery("");
      const all = groups.flatMap((group) => group.options);
      const at = all.findIndex((option) => option.value === value);
      setActive(at >= 0 ? at : 0);
    }
    setOpen(!open);
  };

  const choose = (option: FontOption) => {
    onChange(option.value);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(Math.min(current + 1, flat.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = flat[current];
      if (option) choose(option);
    } else if (event.key === "Escape") {
      setOpen(false);
      buttonRef.current?.focus();
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-label="Font family"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            toggle();
          }
        }}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-white/12 bg-white/[0.05] px-2 text-paper outline-none transition focus:border-butter/60"
      >
        <span
          className="min-w-0 truncate text-left text-[13px] leading-5"
          style={cssFamily ? { fontFamily: cssFamily } : undefined}
        >
          {label}
        </span>
        <Icon name="dropdown.webp" size={14} className="flex-none opacity-60" />
      </button>

      {open ? (
        <div className="absolute left-0 top-[calc(100%+4px)] z-50 w-full min-w-[230px] overflow-hidden rounded-xl border border-ink/10 bg-white shadow-xl">
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            aria-label="Search fonts"
            placeholder="Search fonts"
            className="w-full border-b border-ink/10 bg-transparent px-3 py-2 text-xs text-ink outline-none placeholder:text-soft/60"
          />
          <div role="listbox" aria-label="Font family" className="thin-scrollbar max-h-80 overflow-y-auto py-1">
            {visible.length === 0 ? (
              <p className="px-3 py-4 text-xs text-soft">No fonts match “{query.trim()}”.</p>
            ) : (
              visible.map((group) => (
                <div key={group.label || "current"}>
                  {group.label ? (
                    <p className="px-3 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-soft">
                      {group.label}
                    </p>
                  ) : null}
                  {group.options.map((option) => {
                    const at = flat.indexOf(option);
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="option"
                        aria-selected={option.value === value}
                        data-active={at === current}
                        onMouseEnter={() => setActive(at)}
                        onClick={() => choose(option)}
                        className={cn(
                          "flex w-full items-center gap-2 px-3 py-[7px] text-left transition-colors",
                          at === current ? "bg-flame/10" : "hover:bg-ink/5",
                        )}
                      >
                        <span
                          className="min-w-0 flex-1 truncate text-[15px] leading-[1.35] text-ink"
                          style={{
                            fontFamily: option.cssFamily,
                            fontWeight: option.weight,
                            fontStyle: option.italic ? "italic" : undefined,
                          }}
                        >
                          {option.label}
                        </span>
                        {option.value === value ? <Icon name="check.webp" size={14} className="flex-none" /> : null}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
