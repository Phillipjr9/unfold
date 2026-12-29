"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { bytesFile, textFile } from "@/lib/tools/helpers";
import {
  fillForm,
  formValuesToCsv,
  getFormValues,
  listFormFieldsDetailed,
  parseCsv,
  readFileBuffer,
  type FormFieldDetail,
  type FormValue,
  type ParsedCsv,
} from "@/lib/tools/helpers";
import { deleteTemplate, getTemplate, listTemplates, saveTemplate, type TemplateSummary } from "@/lib/templates";
import { cn, fileStem, formatBytes, timeAgo } from "@/lib/format";
import type { NamedFile } from "@/lib/files";

/**
 * The workflow layer around forms: reusable templates, filling the same form
 * once per spreadsheet row, and reading a filled form's answers back out.
 * Everything runs in the browser; templates live in IndexedDB on this device.
 */

const MAX_BULK_ROWS = 100;

const prettyName = (name: string): string => {
  const cleaned = name.split(".").pop()?.replace(/[_-]+/g, " ").trim() ?? name;
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : name;
};

const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

const box = "mt-4 rounded-2xl border border-ink/10 bg-paper/60 p-4 sm:p-5";
const errorBox =
  "mt-3 rounded-xl border border-flame/30 bg-flame/[0.06] px-3 py-2 text-sm leading-6 text-ink";

export function TemplatesPanel({ onUse }: { onUse: (file: File) => void }) {
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [pending, setPending] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const all = await listTemplates();
        if (live) setTemplates(all);
      } catch {
        if (live) {
          setTemplates([]);
          setError("Saved templates couldn’t be read in this browser.");
        }
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const save = async () => {
    if (!pending || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const bytes = await readFileBuffer(pending);
      const summary = await saveTemplate(name, pending.name, bytes);
      setTemplates((current) => [summary, ...(current ?? [])]);
      setPending(null);
      setName("");
      setInputKey((value) => value + 1);
      setNotice(`Saved “${summary.name}” — blank, with ${summary.fieldCount} field${summary.fieldCount === 1 ? "" : "s"}. Use it any time from here or Bulk Fill.`);
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : "That template couldn’t be saved here.");
    } finally {
      setBusy(false);
    }
  };

  const use = async (id: string) => {
    const found = await getTemplate(id);
    if (!found) {
      setError("That template is no longer saved in this browser.");
      return;
    }
    onUse(new File([found.bytes], found.fileName, { type: "application/pdf" }));
  };

  const download = async (template: TemplateSummary) => {
    const found = await getTemplate(template.id);
    if (!found) return;
    const url = URL.createObjectURL(new Blob([found.bytes], { type: "application/pdf" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = found.fileName;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const remove = async (id: string) => {
    await deleteTemplate(id).catch(() => undefined);
    setTemplates((current) => (current ?? []).filter((each) => each.id !== id));
  };

  return (
    <div className={box}>
      <p className="text-sm font-medium text-ink">Save a form as a reusable template</p>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-soft">
        Any PDF with fillable fields — one you built with Create Fillable Form, or received filled in. It is emptied
        before saving, and kept only in this browser. “Use” opens it in Fill Out PDF Form; Bulk Fill can take it too.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_220px_auto] sm:items-end">
        <label className="block rounded-xl border-2 border-dashed border-ink/20 bg-paper/60 p-4 text-center">
          <Icon name="folder.webp" size={30} />
          <span className="mt-1 block text-sm font-medium text-ink">{pending ? pending.name : "Choose a fillable PDF"}</span>
          <span className="mt-0.5 block text-xs text-soft">PDF with form fields</span>
          <input
            key={inputKey}
            type="file"
            accept=".pdf"
            className="mt-2 block w-full text-xs text-soft"
            onChange={(event) => {
              const picked = event.target.files?.[0] ?? null;
              setPending(picked);
              setName(picked ? fileStem(picked.name) : "");
              setError(null);
              setNotice(null);
            }}
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-soft">Template name</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Application form"
            className="mt-1 h-10 w-full rounded-lg border border-ink/15 bg-white px-3 text-sm text-ink outline-none focus:border-flame/60"
          />
        </label>
        <button
          type="button"
          disabled={!pending || busy}
          onClick={() => void save()}
          className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-ink px-4 text-sm font-semibold text-paper transition-colors hover:bg-flame disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="check.webp" size={16} />}
          {busy ? "Saving…" : "Save template"}
        </button>
      </div>
      {error ? <p role="alert" className={errorBox}>{error}</p> : null}
      {notice ? <p role="status" className={errorBox + " border-moss/30 bg-moss/[0.06]"}>{notice}</p> : null}

      <p className="mt-6 font-mono text-[10px] uppercase tracking-[0.18em] text-soft">
        Saved in this browser{templates ? ` (${templates.length})` : ""}
      </p>
      {templates === null ? (
        <p className="mt-2 text-sm text-soft">Loading templates…</p>
      ) : templates.length === 0 ? (
        <p className="mt-2 rounded-xl border border-dashed border-ink/15 bg-white/60 px-4 py-3 text-sm leading-6 text-soft">
          No templates yet. Build fields on a PDF with Create Fillable Form, export it, then save it here — next
          month’s identical form starts filled and ready.
        </p>
      ) : (
        <ul className="mt-2.5 space-y-2">
          {templates.map((template) => (
            <li
              key={template.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-ink/10 bg-white px-4 py-3"
            >
              <Icon name="bookmark-tabs.webp" size={30} className="flex-none" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-serif text-[16px] leading-5 text-ink">{template.name}</span>
                <span className="mt-0.5 block truncate text-[11px] text-soft">
                  {template.fieldCount} field{template.fieldCount === 1 ? "" : "s"} · {formatBytes(template.size)} · saved{" "}
                  {timeAgo(template.updatedAt)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void use(template.id)}
                className="inline-flex h-9 cursor-pointer items-center rounded-full bg-ink px-4 text-xs font-semibold text-paper transition-colors hover:bg-flame"
              >
                Use template
              </button>
              <button
                type="button"
                onClick={() => void download(template)}
                aria-label={`Download ${template.name}`}
                title="Download the blank PDF"
                className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-ink/15 text-ink transition-colors hover:border-flame/60 hover:text-flame"
              >
                <Icon name="download.webp" size={16} />
              </button>
              <button
                type="button"
                onClick={() => void remove(template.id)}
                aria-label={`Delete ${template.name}`}
                title="Delete template"
                className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-ink/15 text-soft transition-colors hover:border-flame/60 hover:text-flame"
              >
                <Icon name="trash.webp" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type LoadedForm = { label: string; fileName: string; bytes: ArrayBuffer; fields: FormFieldDetail[] };

export function BulkFillPanel({
  onExported,
}: {
  onExported: (file: NamedFile, message: string, parts?: NamedFile[]) => void;
}) {
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [form, setForm] = useState<LoadedForm | null>(null);
  const [csv, setCsv] = useState<(ParsedCsv & { name: string }) | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [nameBy, setNameBy] = useState<"first" | "row">("first");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const all = await listTemplates();
        if (live) setTemplates(all);
      } catch {
        // Templates are a convenience here; uploading a PDF still works.
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const loadForm = async (bytes: ArrayBuffer, label: string, fileName: string) => {
    setError(null);
    const fields = await listFormFieldsDetailed(bytes);
    if (fields.length === 0) {
      setForm(null);
      setError("That PDF has no fillable fields. Build them with Create Fillable Form, or pick a saved template.");
      return;
    }
    setForm({ label, fileName, bytes, fields });
    setOverrides({});
  };

  const autoColumn = (field: FormFieldDetail): string => {
    if (!csv) return "";
    const wanted = [norm(field.name), norm(prettyName(field.name))];
    return csv.headers.find((header) => wanted.includes(norm(header))) ?? "";
  };

  const columnFor = (field: FormFieldDetail): string => overrides[field.name] ?? autoColumn(field);

  const matched = useMemo(
    () => (form ? form.fields.filter((field) => columnFor(field) !== "") : []),
    // columnFor reads csv + overrides; both are in the deps below via form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form, csv, overrides],
  );

  const warnings = useMemo(() => {
    if (!form || !csv) return [] as string[];
    const out: string[] = [];
    for (const field of form.fields) {
      const column = columnFor(field);
      if (column === "") {
        if (field.required) out.push(`“${prettyName(field.name)}” is required but no column is mapped to it.`);
        continue;
      }
      if ((field.type === "Dropdown" || field.type === "Radio button") && field.options.length > 0) {
        const bad = new Set(csv.rows.map((row) => row[column] ?? "").filter((value) => value !== "" && !field.options.includes(value)));
        if (bad.size > 0) {
          out.push(`“${prettyName(field.name)}” has values outside its choices (${[...bad].slice(0, 3).join(", ")}); those rows will leave it blank.`);
        }
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, csv, overrides]);

  const run = async () => {
    if (!form || !csv || busy) return;
    if (matched.length === 0) {
      setError("No columns match the form’s fields yet. Map at least one field to a column below.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      const parts: NamedFile[] = [];
      const usedNames = new Set<string>();
      const firstColumn = csv.headers[0];
      for (let index = 0; index < csv.rows.length; index += 1) {
        const row = csv.rows[index];
        setProgress(`Filling ${index + 1} of ${csv.rows.length}…`);
        const values: Record<string, string> = {};
        for (const field of form.fields) {
          const column = columnFor(field);
          if (column !== "") values[field.name] = row[column] ?? "";
        }
        const bytes = await fillForm(form.bytes, values);
        let base =
          nameBy === "first"
            ? (row[firstColumn] ?? "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "")
            : "";
        if (!base) base = `row-${String(index + 1).padStart(2, "0")}`;
        let fileName = `${base}.pdf`;
        let suffix = 2;
        while (usedNames.has(fileName)) {
          fileName = `${base}-${suffix}.pdf`;
          suffix += 1;
        }
        usedNames.add(fileName);
        zip.file(fileName, bytes);
        parts.push(bytesFile(bytes, fileName));
      }
      setProgress("Packing the ZIP…");
      const blob = await zip.generateAsync({ type: "uint8array" });
      const zipName = `${fileStem(form.fileName)}-bulk-filled.zip`;
      onExported(
        bytesFile(blob, zipName, "application/zip"),
        `Filled ${csv.rows.length} ${csv.rows.length === 1 ? "copy" : "copies"} of ${form.label} — one PDF per spreadsheet row, packed in ${zipName}.`,
        parts,
      );
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : "Bulk filling didn’t finish. Please try again.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <div className={box}>
      <p className="text-sm font-medium text-ink">Fill one form, once per spreadsheet row</p>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-soft">
        Choose the blank form — upload it or pick a saved template — then a CSV whose headings match the field names.
        “Full name”, “full_name” and “FullName” all match the same field. You get a ZIP with one filled PDF per row.
      </p>

      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <div className="space-y-3">
          <label className="block rounded-xl border-2 border-dashed border-ink/20 bg-paper/60 p-4 text-center">
            <Icon name="clipboard.webp" size={30} />
            <span className="mt-1 block text-sm font-medium text-ink">{form ? form.label : "Choose the blank form"}</span>
            <span className="mt-0.5 block text-xs text-soft">
              {form ? `${form.fields.length} fields` : "PDF with fillable fields"}
            </span>
            <input
              type="file"
              accept=".pdf"
              className="mt-2 block w-full text-xs text-soft"
              onChange={(event) => {
                const picked = event.target.files?.[0];
                if (picked) void readFileBuffer(picked).then((bytes) => loadForm(bytes, picked.name, picked.name)).catch(() => setError("That PDF couldn’t be read."));
              }}
            />
          </label>
          {templates.length > 0 ? (
            <label className="block">
              <span className="text-xs font-medium text-soft">…or a saved template</span>
              <select
                className="mt-1 h-10 w-full cursor-pointer rounded-lg border border-ink/15 bg-white px-3 text-sm text-ink outline-none focus:border-flame/60"
                defaultValue=""
                onChange={(event) => {
                  const id = event.target.value;
                  if (!id) return;
                  void getTemplate(id)
                    .then((found) => {
                      if (found) return loadForm(found.bytes, found.name, found.fileName);
                      setError("That template is no longer saved in this browser.");
                    })
                    .catch(() => setError("That template couldn’t be read."));
                }}
              >
                <option value="">Choose a template…</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name} ({template.fieldCount} fields)
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <label className="block rounded-xl border-2 border-dashed border-ink/20 bg-paper/60 p-4 text-center">
          <Icon name="table.svg" size={30} />
          <span className="mt-1 block text-sm font-medium text-ink">{csv ? csv.name : "Choose the spreadsheet (CSV)"}</span>
          <span className="mt-0.5 block text-xs text-soft">
            {csv ? `${csv.rows.length} rows · ${csv.headers.length} columns` : "First row is the headings; up to 100 rows"}
          </span>
          <input
            type="file"
            accept=".csv,text/csv"
            className="mt-2 block w-full text-xs text-soft"
            onChange={(event) => {
              const picked = event.target.files?.[0];
              if (!picked) return;
              void picked
                .text()
                .then((text) => {
                  const parsed = parseCsv(text);
                  if (parsed.rows.length === 0) {
                    setError("That CSV has a heading row but no data rows.");
                    return;
                  }
                  if (parsed.rows.length > MAX_BULK_ROWS) {
                    setCsv(null);
                    setError(`That CSV has ${parsed.rows.length} rows. Split it into lists of ${MAX_BULK_ROWS} or fewer and run each — a browser can only hold so many PDFs at once.`);
                    return;
                  }
                  setCsv({ ...parsed, name: picked.name });
                  setError(null);
                })
                .catch(() => setError("That CSV couldn’t be read."));
            }}
          />
        </label>
      </div>

      {form && csv ? (
        <>
          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-ink/10 bg-white p-3.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-soft">
                Which column fills which field ({matched.length} of {form.fields.length})
              </p>
              <ul className="thin-scrollbar mt-2.5 max-h-72 space-y-2 overflow-y-auto pr-1">
                {form.fields.map((field) => (
                  <li key={field.name} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs text-ink" title={field.name}>
                      {prettyName(field.name)}
                      {field.required ? <span className="text-flame"> *</span> : null}
                      <span className="block truncate font-mono text-[10px] text-soft">{field.name}</span>
                    </span>
                    <select
                      aria-label={`Column for ${prettyName(field.name)}`}
                      value={columnFor(field)}
                      onChange={(event) => setOverrides((current) => ({ ...current, [field.name]: event.target.value }))}
                      className="h-9 w-44 flex-none cursor-pointer rounded-lg border border-ink/15 bg-paper-3 px-2 text-xs text-ink outline-none focus:border-flame/60"
                    >
                      <option value="">Not filled</option>
                      {csv.headers.map((header) => (
                        <option key={header} value={header}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
              <label className="mt-3 block">
                <span className="text-xs font-medium text-soft">Name each PDF after</span>
                <select
                  value={nameBy}
                  onChange={(event) => setNameBy(event.target.value as "first" | "row")}
                  className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-ink/15 bg-paper-3 px-2 text-xs text-ink outline-none focus:border-flame/60"
                >
                  <option value="first">First column’s value (e.g. the person’s name)</option>
                  <option value="row">Row numbers (row-01, row-02…)</option>
                </select>
              </label>
            </div>

            <div className="rounded-xl border border-ink/10 bg-white p-3.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-soft">Preview — first rows</p>
              <div className="thin-scrollbar mt-2.5 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-ink/10 text-soft">
                      {matched.map((field) => (
                        <th key={field.name} className="max-w-36 truncate px-2 py-1.5 font-medium">
                          {prettyName(field.name)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {csv.rows.slice(0, 4).map((row, index) => (
                      <tr key={index} className="border-b border-ink/5 text-ink">
                        {matched.map((field) => {
                          const column = columnFor(field);
                          return (
                            <td key={field.name} className="max-w-36 truncate px-2 py-1.5" title={row[column] ?? ""}>
                              {row[column] || <span className="text-soft">—</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {warnings.length > 0 ? (
                <ul className="mt-3 space-y-1.5">
                  {warnings.map((warning) => (
                    <li key={warning} className="flex gap-1.5 text-xs leading-5 text-ink/80">
                      <Icon name="warning.webp" size={14} className="mt-1 flex-none text-flame" />
                      {warning}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 flex items-center gap-1.5 text-xs text-soft">
                  <Icon name="check.webp" size={14} className="text-moss" />
                  Every mapped value fits its field.
                </p>
              )}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy || matched.length === 0}
              onClick={() => void run()}
              className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-flame px-5 text-sm font-semibold text-white transition-colors hover:bg-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="run.webp" size={17} />}
              {busy ? progress || "Filling…" : `Fill ${csv.rows.length} ${csv.rows.length === 1 ? "copy" : "copies"} and pack a ZIP`}
            </button>
            <span className="text-xs text-soft">One filled PDF per row. The blank form itself is never changed.</span>
          </div>
        </>
      ) : (
        <p className="mt-4 text-sm leading-6 text-soft">
          Pick a blank form and a CSV and the column matching appears here — headings like “Full name” match the{" "}
          <span className="font-mono text-xs">full_name</span> field automatically.
        </p>
      )}
      {error ? <p role="alert" className={errorBox}>{error}</p> : null}
    </div>
  );
}

export function ExtractPanel({
  onExported,
}: {
  onExported: (file: NamedFile, message: string) => void;
}) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [values, setValues] = useState<FormValue[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className={box}>
      <p className="text-sm font-medium text-ink">Read the answers out of a filled form</p>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-soft">
        Choose a filled PDF and every field’s answer comes back as a table you can download as CSV — one row per
        field. Handy for checking a form before it goes back, or for gathering answers from returns.
      </p>
      <label className="mt-3 block max-w-xl rounded-xl border-2 border-dashed border-ink/20 bg-paper/60 p-4 text-center">
        <Icon name="clipboard.webp" size={30} />
        <span className="mt-1 block text-sm font-medium text-ink">{fileName ?? "Choose a filled PDF"}</span>
        <span className="mt-0.5 block text-xs text-soft">PDF with form fields</span>
        <input
          type="file"
          accept=".pdf"
          className="mt-2 block w-full text-xs text-soft"
          onChange={(event) => {
            const picked = event.target.files?.[0];
            if (!picked) return;
            setFileName(picked.name);
            setValues(null);
            setError(null);
            void readFileBuffer(picked)
              .then((bytes) => getFormValues(bytes))
              .then((found) => setValues(found))
              .catch(() => setError("That PDF couldn’t be read."));
          }}
        />
      </label>
      {error ? <p role="alert" className={errorBox}>{error}</p> : null}

      {values !== null && values.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-ink/15 bg-white/60 px-4 py-3 text-sm leading-6 text-soft">
          No form fields were found in that PDF — its answers were typed or printed on the page, not saved in fields.
          Open it in the workspace editor to read the words instead.
        </p>
      ) : values !== null ? (
        <>
          <div className="thin-scrollbar mt-4 max-h-80 overflow-auto rounded-xl border border-ink/10 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-paper-3">
                <tr className="text-[11px] uppercase tracking-wide text-soft">
                  <th className="px-3 py-2 font-medium">Field</th>
                  <th className="px-3 py-2 font-medium">Answer</th>
                </tr>
              </thead>
              <tbody>
                {values.map((entry) => (
                  <tr key={entry.name} className="border-t border-ink/5">
                    <td className="max-w-56 px-3 py-2 align-top">
                      <span className="block truncate text-ink" title={entry.name}>{prettyName(entry.name)}</span>
                      <span className="block truncate font-mono text-[10px] text-soft">
                        {entry.name} · {entry.type}
                        {entry.required ? " · required" : ""}
                      </span>
                    </td>
                    <td className={cn("px-3 py-2 align-top text-ink/85", entry.value === "" && "text-soft")}>
                      {entry.value || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {fileName ? (
            <button
              type="button"
              onClick={() =>
                onExported(
                  textFile(formValuesToCsv(values), `${fileStem(fileName)}-form-data.csv`, "text/csv;charset=utf-8"),
                  `Extracted ${values.length} field${values.length === 1 ? "" : "s"} as CSV.`,
                )
              }
              className="mt-4 inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-flame px-5 text-sm font-semibold text-white transition-colors hover:bg-ink"
            >
              <Icon name="download.webp" size={17} />
              Download answers as CSV
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
