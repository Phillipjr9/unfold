"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { bytesFile } from "@/lib/tools/helpers";
import {
  createFillableForm,
  listFormFieldsDetailed,
  pdfPageSizes,
  readFileBuffer,
  type FormFieldDetail,
  type NewFormField,
} from "@/lib/tools/helpers";
import { renderPdfPages } from "@/lib/pdf/import";
import { saveTemplate } from "@/lib/templates";
import { cn, fileStem } from "@/lib/format";
import type { NamedFile } from "@/lib/files";

/**
 * The two form tools' working surfaces.
 *
 * FormCreator draws real AcroForm fields onto a static PDF: click the page to
 * place a field, drag it where it belongs, then export. FormFillPanel puts
 * each existing field's control where the field is drawn on the page (from
 * its widget rectangle), with the same controls in a list below for fields
 * that carry no position — both write to the one set of values.
 */

type DraftType = NewFormField["type"];

const TYPE_LABELS: Record<DraftType, string> = {
  text: "Text",
  checkbox: "Checkbox",
  dropdown: "Dropdown",
  date: "Date",
  signature: "Signature",
};

const TYPE_ICONS: Record<DraftType, string> = {
  text: "text.webp",
  checkbox: "check.webp",
  dropdown: "dropdown.webp",
  date: "numbers.webp",
  signature: "sign.webp",
};

type DraftField = {
  id: string;
  name: string;
  label: string;
  type: DraftType;
  optionsText: string;
  required: boolean;
  page: number;
  /** Percentages of the page: where the field's box starts. */
  left: number;
  top: number;
  /** Percentages of the page: the box's size. */
  width: number;
  height: number;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function slugFor(label: string, taken: Set<string>): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "field";
  let name = base;
  let suffix = 2;
  while (taken.has(name)) {
    name = `${base}_${suffix}`;
    suffix += 1;
  }
  return name;
}

/** A fresh field's size on a page, as percentages: a line of text, a square tick box. */
function sizeFor(type: DraftType, page: { width: number; height: number }): { width: number; height: number } {
  const heightPt = type === "signature" ? 30 : type === "checkbox" ? 20 : 24;
  const widthPt =
    type === "checkbox" ? 20 : type === "date" ? 130 : type === "dropdown" ? 180 : type === "signature" ? 240 : 210;
  return {
    width: clamp((widthPt / page.width) * 100, 4, 92),
    height: clamp((heightPt / page.height) * 100, 1.5, 40),
  };
}

type LoadedDoc = { file: File; buffer: ArrayBuffer; sizes: Array<{ width: number; height: number }> };

export function FormCreator({
  file,
  onExported,
}: {
  file: File | null;
  onExported: (file: NamedFile, message: string) => void;
}) {
  const [doc, setDoc] = useState<LoadedDoc | null>(null);
  const [imageState, setImageState] = useState<{ doc: LoadedDoc; page: number; src: string } | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [fields, setFields] = useState<DraftField[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [nextType, setNextType] = useState<DraftType>("text");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ bytes: Uint8Array; sig: string } | null>(null);
  const [templateState, setTemplateState] = useState<"idle" | "saving" | "saved">("idle");
  const pageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const counterRef = useRef(0);

  // A new file starts a blank form. Adjusting state during render is React's
  // sanctioned pattern for a prop change; the image below is keyed by the
  // document and page it was rendered for, so a stale one is never shown.
  const [prevFile, setPrevFile] = useState<File | null>(file);
  if (prevFile !== file) {
    setPrevFile(file);
    setDoc(null);
    setFields([]);
    setSelectedId(null);
    setPageIdx(0);
    setError(null);
    setMade(null);
    setTemplateState("idle");
  }
  const image = imageState && doc && imageState.doc === doc && imageState.page === pageIdx ? imageState.src : null;

  useEffect(() => {
    if (!file) return;
    let live = true;
    void (async () => {
      try {
        const buffer = await readFileBuffer(file);
        const sizes = await pdfPageSizes(buffer);
        if (!live || sizes.length === 0) return;
        setDoc({ file, buffer, sizes });
        setFields([]);
        setSelectedId(null);
        setPageIdx(0);
        setError(null);
      } catch {
        if (live) setError("That PDF couldn’t be opened for form building. It may be damaged or still encrypted.");
      }
    })();
    return () => {
      live = false;
    };
  }, [file]);

  useEffect(() => {
    if (!doc) return;
    let live = true;
    void (async () => {
      try {
        const { images } = await renderPdfPages(doc.buffer, [pageIdx]);
        if (live) setImageState({ doc, page: pageIdx, src: images[pageIdx] ?? "" });
      } catch {
        if (live) setImageState({ doc, page: pageIdx, src: "" });
      }
    })();
    return () => {
      live = false;
    };
  }, [doc, pageIdx]);

  const pageSize = doc?.sizes[pageIdx];
  const selected = fields.find((field) => field.id === selectedId) ?? null;
  const madeCurrent = made !== null && made.sig === JSON.stringify(fields);
  const pageFields = fields.filter((field) => field.page === pageIdx);

  const placeAt = (clientX: number, clientY: number) => {
    const box = pageRef.current?.getBoundingClientRect();
    if (!box || !pageSize) return;
    const size = sizeFor(nextType, pageSize);
    const atX = ((clientX - box.left) / box.width) * 100;
    const atY = ((clientY - box.top) / box.height) * 100;
    const label = TYPE_LABELS[nextType] === "Text" ? "Text field" : TYPE_LABELS[nextType];
    const name = slugFor(label, new Set(fields.map((field) => field.name)));
    counterRef.current += 1;
    const field: DraftField = {
      id: `f${counterRef.current}`,
      name,
      label,
      type: nextType,
      optionsText: "",
      required: false,
      page: pageIdx,
      left: clamp(atX - size.width / 2, 0, 100 - size.width),
      top: clamp(atY - size.height / 2, 0, 100 - size.height),
      width: size.width,
      height: size.height,
    };
    setFields((current) => [...current, field]);
    setSelectedId(field.id);
    setError(null);
  };

  const updateSelected = (patch: Partial<DraftField>) => {
    if (!selectedId) return;
    setFields((current) =>
      current.map((field) => {
        if (field.id !== selectedId) return field;
        const next = { ...field, ...patch };
        if (patch.type && patch.type !== field.type && pageSize) {
          const size = sizeFor(patch.type, pageSize);
          next.width = size.width;
          next.height = size.height;
          next.left = clamp(next.left, 0, 100 - size.width);
          next.top = clamp(next.top, 0, 100 - size.height);
        }
        if (patch.width !== undefined) next.left = clamp(next.left, 0, 100 - next.width);
        return next;
      }),
    );
  };

  const percentAt = (clientX: number, clientY: number) => {
    const box = pageRef.current?.getBoundingClientRect();
    if (!box) return null;
    return {
      x: ((clientX - box.left) / box.width) * 100,
      y: ((clientY - box.top) / box.height) * 100,
    };
  };

  const exportForm = async () => {
    if (!doc || busy) return;
    if (fields.length === 0) {
      setError("Place at least one field on the page first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const specs: NewFormField[] = fields.map((field) => {
        const size = doc.sizes[field.page];
        const widthPt = (field.width / 100) * size.width;
        const heightPt = (field.height / 100) * size.height;
        return {
          name: field.name,
          type: field.type,
          options: field.type === "dropdown" ? field.optionsText.split(",").map((o) => o.trim()).filter(Boolean) : undefined,
          required: field.required,
          page: field.page,
          x: (field.left / 100) * size.width,
          y: size.height - ((field.top + field.height) / 100) * size.height,
          width: widthPt,
          height: heightPt,
        };
      });
      const bytes = await createFillableForm(doc.buffer, specs);
      setMade({ bytes, sig: JSON.stringify(fields) });
      setTemplateState("idle");
      const made = bytesFile(bytes, `${fileStem(doc.file.name)}-fillable.pdf`);
      onExported(made, `Fillable form ready — ${fields.length} field${fields.length === 1 ? "" : "s"} placed. Anyone can open it and type straight in.`);
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : "The fillable form couldn’t be made. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!file) {
    return (
      <div className="mt-4 rounded-2xl border border-ink/10 bg-paper/60 p-5 text-sm leading-6 text-soft">
        Choose a PDF above, then click anywhere on its pages to place form fields — text, checkboxes, dropdowns, dates
        and signatures. Drag a field to move it, then export a fillable PDF anyone can type into.
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-2xl border border-ink/10 bg-paper/60 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium text-ink">Click the page to place a field</p>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(TYPE_LABELS) as DraftType[]).map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={nextType === type}
              onClick={() => setNextType(type)}
              className={cn(
                "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                nextType === type
                  ? "border-flame bg-flame text-white"
                  : "border-ink/15 bg-white text-ink hover:border-flame/60 hover:text-flame",
              )}
            >
              <Icon name={TYPE_ICONS[type]} size={15} />
              {TYPE_LABELS[type]}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 text-xs leading-5 text-soft">
        Drag a placed field to move it. A signature field takes a typed name in any reader.
      </p>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-[1fr_300px]">
        <div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={pageIdx <= 0}
              onClick={() => setPageIdx((value) => Math.max(0, value - 1))}
              className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-full border border-ink/15 bg-white px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-flame/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Icon name="prev.webp" size={15} /> Previous
            </button>
            <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-soft">
              Page {pageIdx + 1} of {doc?.sizes.length ?? 0}
            </span>
            <button
              type="button"
              disabled={!doc || pageIdx >= doc.sizes.length - 1}
              onClick={() => setPageIdx((value) => Math.min((doc?.sizes.length ?? 1) - 1, value + 1))}
              className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-full border border-ink/15 bg-white px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-flame/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next <Icon name="next.webp" size={15} />
            </button>
          </div>

          <div
            ref={pageRef}
            role="img"
            aria-label={`Page ${pageIdx + 1}. Click to place a ${TYPE_LABELS[nextType].toLowerCase()} field.`}
            onClick={(event) => {
              if (event.target === event.currentTarget || (event.target as HTMLElement).tagName === "IMG") {
                placeAt(event.clientX, event.clientY);
              }
            }}
            className="relative mt-3 w-full cursor-crosshair select-none overflow-hidden rounded-lg border border-ink/15 bg-white shadow-sm"
          >
            {image && pageSize ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={image} alt="" className="block w-full" draggable={false} />
            ) : (
              <div style={{ aspectRatio: pageSize ? `${pageSize.width}/${pageSize.height}` : "1/1.3" }} className="flex items-center justify-center bg-paper-3 text-sm text-soft">
                Loading page…
              </div>
            )}
            {pageFields.map((field) => (
              <div
                key={field.id}
                role="button"
                tabIndex={0}
                aria-label={`${field.label} field. Drag to move.`}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  const at = percentAt(event.clientX, event.clientY);
                  if (!at) return;
                  dragRef.current = { id: field.id, dx: at.x - field.left, dy: at.y - field.top };
                  setSelectedId(field.id);
                }}
                onPointerMove={(event) => {
                  const drag = dragRef.current;
                  if (!drag || drag.id !== field.id) return;
                  const at = percentAt(event.clientX, event.clientY);
                  if (!at) return;
                  setFields((current) =>
                    current.map((each) =>
                      each.id === field.id
                        ? { ...each, left: clamp(at.x - drag.dx, 0, 100 - each.width), top: clamp(at.y - drag.dy, 0, 100 - each.height) }
                        : each,
                    ),
                  );
                }}
                onPointerUp={() => {
                  dragRef.current = null;
                }}
                onPointerCancel={() => {
                  dragRef.current = null;
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelectedId(field.id);
                  }
                }}
                style={{ left: `${field.left}%`, top: `${field.top}%`, width: `${field.width}%`, height: `${field.height}%` }}
                className={cn(
                  "absolute touch-none rounded-[3px] border-2 border-dashed bg-flame/[0.08] transition-colors",
                  selectedId === field.id ? "border-flame bg-flame/[0.16]" : "border-flame/60 hover:border-flame",
                )}
              >
                <span className="pointer-events-none absolute -top-2 left-0 max-w-full truncate rounded bg-flame px-1.5 py-px font-sans text-[9px] font-semibold uppercase tracking-wide text-white">
                  {field.label}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-soft">
            {pageFields.length} field{pageFields.length === 1 ? "" : "s"} on this page · {fields.length} in total
          </p>
        </div>

        <div className="space-y-4">
          {selected ? (
            <div className="rounded-xl border border-ink/10 bg-white p-3.5">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                <Icon name={TYPE_ICONS[selected.type]} size={16} />
                {selected.label} field
              </p>
              <label className="mt-3 block">
                <span className="text-xs font-medium text-soft">Field name (what the data is saved under)</span>
                <input
                  value={selected.name}
                  onChange={(event) => updateSelected({ name: event.target.value })}
                  className="mt-1 h-10 w-full rounded-lg border border-ink/15 bg-paper-3 px-3 text-sm text-ink outline-none focus:border-flame/60"
                />
              </label>
              <label className="mt-3 block">
                <span className="text-xs font-medium text-soft">Shown label</span>
                <input
                  value={selected.label}
                  onChange={(event) => updateSelected({ label: event.target.value })}
                  className="mt-1 h-10 w-full rounded-lg border border-ink/15 bg-paper-3 px-3 text-sm text-ink outline-none focus:border-flame/60"
                />
              </label>
              <label className="mt-3 block">
                <span className="text-xs font-medium text-soft">Type</span>
                <select
                  value={selected.type}
                  onChange={(event) => updateSelected({ type: event.target.value as DraftType })}
                  className="mt-1 h-10 w-full rounded-lg border border-ink/15 bg-paper-3 px-3 text-sm text-ink outline-none focus:border-flame/60"
                >
                  {(Object.keys(TYPE_LABELS) as DraftType[]).map((type) => (
                    <option key={type} value={type}>
                      {TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </label>
              {selected.type === "dropdown" ? (
                <label className="mt-3 block">
                  <span className="text-xs font-medium text-soft">Choices, separated by commas</span>
                  <input
                    value={selected.optionsText}
                    onChange={(event) => updateSelected({ optionsText: event.target.value })}
                    placeholder="Basic, Plus, Premium"
                    className="mt-1 h-10 w-full rounded-lg border border-ink/15 bg-paper-3 px-3 text-sm text-ink outline-none focus:border-flame/60"
                  />
                </label>
              ) : null}
              {selected.type !== "checkbox" ? (
                <label className="mt-3 block">
                  <span className="text-xs font-medium text-soft">Width</span>
                  <input
                    type="range"
                    min={10}
                    max={92}
                    step={1}
                    value={Math.round(selected.width)}
                    onChange={(event) => updateSelected({ width: Number(event.target.value) })}
                    className="mt-1 w-full accent-[#c8471f]"
                  />
                </label>
              ) : null}
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={selected.required}
                  onChange={(event) => updateSelected({ required: event.target.checked })}
                  className="h-4 w-4 accent-[#c8471f]"
                />
                Required — must be filled in
              </label>
              <button
                type="button"
                onClick={() => {
                  setFields((current) => current.filter((field) => field.id !== selected.id));
                  setSelectedId(null);
                }}
                className="mt-3 inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-flame/40 px-3 py-1.5 text-xs font-medium text-flame transition-colors hover:bg-flame hover:text-white"
              >
                <Icon name="trash.webp" size={14} /> Delete field
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-ink/10 bg-white p-3.5 text-sm leading-6 text-soft">
              Click anywhere on the page to place your first field. Pick its kind above, then drag it onto the blank it
              labels.
            </div>
          )}

          {fields.length > 0 ? (
            <div className="rounded-xl border border-ink/10 bg-white p-3.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-soft">Fields in this form</p>
              <ul className="mt-2 space-y-1.5">
                {fields.map((field) => (
                  <li key={field.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(field.id);
                        setPageIdx(field.page);
                      }}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors",
                        selectedId === field.id
                          ? "border-flame bg-flame/[0.06] text-ink"
                          : "border-ink/10 text-soft hover:border-flame/50 hover:text-ink",
                      )}
                    >
                      <Icon name={TYPE_ICONS[field.type]} size={14} />
                      <span className="min-w-0 flex-1 truncate">
                        {field.label} · page {field.page + 1} · {TYPE_LABELS[field.type]}
                        {field.required ? " · required" : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <button
            type="button"
            disabled={busy || fields.length === 0}
            onClick={() => void exportForm()}
            className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-flame px-5 text-sm font-semibold text-white transition-colors hover:bg-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="download.webp" size={17} />}
            {busy ? "Making form…" : `Export fillable PDF (${fields.length} field${fields.length === 1 ? "" : "s"})`}
          </button>
          {madeCurrent ? (
            <div>
              <button
                type="button"
                disabled={templateState !== "idle" || !doc}
                onClick={() => {
                  if (!doc || !made) return;
                  setTemplateState("saving");
                  setError(null);
                  void saveTemplate(fileStem(doc.file.name), `${fileStem(doc.file.name)}-fillable.pdf`, made.bytes.slice().buffer as ArrayBuffer)
                    .then(() => setTemplateState("saved"))
                    .catch((caught: unknown) => {
                      setTemplateState("idle");
                      setError(caught instanceof Error && caught.message ? caught.message : "That template couldn’t be saved here.");
                    });
                }}
                className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-ink/20 bg-white px-4 text-sm font-medium text-ink transition-colors hover:border-flame/60 hover:text-flame disabled:cursor-not-allowed disabled:opacity-50"
              >
                {templateState === "saving" ? <span className="spinner" aria-hidden="true" /> : <Icon name={templateState === "saved" ? "check.webp" : "bookmark-tabs.webp"} size={16} />}
                {templateState === "saving" ? "Saving…" : templateState === "saved" ? "Saved as a template" : "Save as template for reuse"}
              </button>
              <p className="mt-1.5 text-center text-[11px] leading-4 text-soft">
                Kept blank in this browser — ready in Form Templates and Bulk Fill.
              </p>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="rounded-xl border border-flame/30 bg-flame/[0.06] px-3 py-2 text-sm leading-6 text-ink">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function prettyName(name: string): string {
  const cleaned = name.split(".").pop()?.replace(/[_-]+/g, " ").trim() ?? name;
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : name;
}

function FieldControl({
  field,
  value,
  onChange,
  onPage,
}: {
  field: FormFieldDetail;
  value: string;
  onChange: (value: string) => void;
  onPage: boolean;
}) {
  if (field.type === "Checkbox") {
    const checked = value.toLowerCase() === "true";
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={prettyName(field.name)}
        onClick={() => onChange(checked ? "" : "true")}
        className={cn(
          "inline-flex cursor-pointer items-center justify-center border transition-colors",
          onPage
            ? "h-full w-full border-flame/70 bg-white/85 text-flame"
            : "h-10 w-10 min-w-10 rounded-lg border-ink/20 bg-white text-flame hover:border-flame/60",
          checked && (onPage ? "bg-flame text-white" : "border-flame bg-flame text-white"),
        )}
      >
        {checked ? <Icon name="check.webp" size={onPage ? 12 : 18} /> : null}
      </button>
    );
  }
  if (field.type === "Dropdown") {
    return (
      <select
        aria-label={prettyName(field.name)}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          "w-full cursor-pointer outline-none focus:border-flame/60",
          onPage
            ? "h-full border border-flame/70 bg-white/85 px-1 text-[11px] leading-tight text-ink"
            : "h-10 rounded-lg border border-ink/15 bg-white px-2.5 text-sm text-ink",
        )}
      >
        <option value="">Choose…</option>
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === "Radio button") {
    if (onPage) return null;
    return (
      <fieldset aria-label={prettyName(field.name)} className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1">
        {field.options.map((option) => (
          <label key={option} className="flex cursor-pointer items-center gap-1.5 text-sm text-ink">
            <input
              type="radio"
              name={field.name}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
              className="h-4 w-4 accent-[#c8471f]"
            />
            {option}
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <input
      aria-label={prettyName(field.name)}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={onPage ? undefined : `Type the ${prettyName(field.name).toLowerCase()}…`}
      className={cn(
        "outline-none focus:border-flame/60",
        onPage
          ? "h-full w-full border border-flame/70 bg-white/85 px-1 text-[11px] leading-tight text-ink"
          : "h-10 w-full rounded-lg border border-ink/15 bg-white px-3 text-sm text-ink",
      )}
    />
  );
}

export function FormFillPanel({
  file,
  fields,
  values,
  onChange,
}: {
  file: File | null;
  fields: FormFieldDetail[];
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
}) {
  const [imgState, setImgState] = useState<{ file: File; key: string; images: Record<number, string> } | null>(null);
  const pagesWithFields = useMemo(
    () => [...new Set(fields.map((field) => field.page).filter((page): page is number => page !== null))].sort((a, b) => a - b),
    [fields],
  );
  const pagesKey = pagesWithFields.join(",");
  const images: Record<number, string> =
    imgState && file && imgState.file === file && imgState.key === pagesKey ? imgState.images : {};

  useEffect(() => {
    if (!file || pagesKey === "") return;
    let live = true;
    void (async () => {
      try {
        const buffer = await readFileBuffer(file);
        const wanted = pagesKey.split(",").map(Number);
        const { images: rendered } = await renderPdfPages(buffer, wanted);
        if (live) setImgState({ file, key: pagesKey, images: rendered });
      } catch {
        if (live) setImgState({ file, key: pagesKey, images: {} });
      }
    })();
    return () => {
      live = false;
    };
  }, [file, pagesKey]);

  if (!file) {
    return (
      <div className="mt-4 rounded-2xl border border-ink/10 bg-paper/60 p-5 text-sm leading-6 text-soft">
        Choose a PDF form above. Its fields will appear here, drawn on the page where they belong — click one and type.
      </div>
    );
  }

  if (fields.length === 0) {
    return (
      <div className="mt-4 rounded-2xl border border-ink/10 bg-paper/60 p-5 text-sm leading-6 text-soft">
        No form fields were found in this PDF. If it should be fillable, build the fields with “Create Fillable Form”
        instead — or open it in the workspace editor to type anywhere.
      </div>
    );
  }

  const onPage = fields.filter((field) => field.page !== null && field.rect && field.pageSize && images[field.page] !== undefined);

  return (
    <div className="mt-4 rounded-2xl border border-ink/10 bg-paper/60 p-4 sm:p-5">
      <p className="text-sm font-medium text-ink">
        {fields.length} field{fields.length === 1 ? "" : "s"} found
        {onPage.length > 0 ? " — click them right on the page" : ""}
      </p>
      <p className="mt-1 text-xs leading-5 text-soft">
        The page controls and the list below stay in sync. When everything is filled, press “Download filled PDF”.
      </p>

      {pagesWithFields.map((page) => {
        const here = onPage.filter((field) => field.page === page);
        if (here.length === 0) return null;
        const size = here[0].pageSize;
        if (!size) return null;
        return (
          <div key={page} className="mx-auto mt-4 max-w-3xl">
            {pagesWithFields.length > 1 ? (
              <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-soft">Page {page + 1}</p>
            ) : null}
            <div className="relative overflow-hidden rounded-lg border border-ink/15 bg-white shadow-sm">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={images[page]} alt="" className="block w-full" />
              {here.map((field) => {
                const rect = field.rect;
                if (!rect || field.type === "Radio button") return null;
                return (
                  <div
                    key={field.name}
                    className="absolute"
                    style={{
                      left: `${(rect.x / size.width) * 100}%`,
                      top: `${(1 - (rect.y + rect.height) / size.height) * 100}%`,
                      width: `${(rect.width / size.width) * 100}%`,
                      height: `${(rect.height / size.height) * 100}%`,
                    }}
                  >
                    <FieldControl field={field} value={values[field.name] ?? ""} onChange={(value) => onChange(field.name, value)} onPage />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      <div className={`mt-5 grid gap-3 sm:grid-cols-2 ${onPage.length > 0 ? "" : ""}`}>
        {fields.map((field) => (
          <div key={field.name} className="rounded-xl border border-ink/10 bg-white p-3">
            <span className="block text-xs font-medium text-ink">
              {prettyName(field.name)}
              <span className="ml-1.5 font-normal text-soft">
                ({field.type}
                {field.required ? " · required" : ""})
              </span>
            </span>
            <div className="mt-1.5">
              <FieldControl field={field} value={values[field.name] ?? ""} onChange={(value) => onChange(field.name, value)} onPage={false} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Re-exported so the tools hub can type its field state from one place.
export type { FormFieldDetail };
export { listFormFieldsDetailed };
