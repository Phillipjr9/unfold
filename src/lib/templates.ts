/**
 * Fillable-form templates the person saved from their own PDFs. Kept in this
 * browser (IndexedDB), like user fonts and no-database documents: a template
 * is blanked of its answers before it is stored, so what is reused later is
 * always the empty form.
 */
import { clearFormValues, getFormValues } from "@/lib/tools/helpers";

export type TemplateSummary = {
  id: string;
  name: string;
  fileName: string;
  size: number;
  fieldCount: number;
  createdAt: string;
  updatedAt: string;
};

type StoredTemplate = TemplateSummary & { bytes: ArrayBuffer };

const newId = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("unfold-templates", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("templates", { keyPath: "id" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      try {
        const transaction = database.transaction("templates", mode);
        const request = run(transaction.objectStore("templates"));
        transaction.oncomplete = () => {
          database.close();
          resolve(request.result);
        };
        transaction.onabort = () => {
          database.close();
          reject(transaction.error);
        };
        transaction.onerror = () => {
          database.close();
          reject(transaction.error);
        };
      } catch (error) {
        database.close();
        reject(error);
      }
    };
  });
}

const summaryOf = ({ bytes: _bytes, ...summary }: StoredTemplate): TemplateSummary => summary;

export async function listTemplates(): Promise<TemplateSummary[]> {
  const all = (await withStore("readonly", (store) => store.getAll())) as StoredTemplate[];
  return all
    .map(summaryOf)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getTemplate(id: string): Promise<StoredTemplate | null> {
  const found = (await withStore("readonly", (store) => store.get(id))) as StoredTemplate | undefined;
  return found ?? null;
}

/**
 * Saves a PDF as a reusable template: its fields are emptied first (a filled
 * form makes a poor master), and a PDF with no fields is refused — there
 * would be nothing to fill later.
 */
export async function saveTemplate(name: string, fileName: string, bytes: ArrayBuffer): Promise<TemplateSummary> {
  const values = await getFormValues(bytes);
  if (values.length === 0) {
    throw new Error("That PDF has no fillable fields. Build them first with Create Fillable Form, then save the template.");
  }
  const blank = await clearFormValues(bytes);
  const exact = blank.slice().buffer as ArrayBuffer;
  const now = new Date().toISOString();
  const template: StoredTemplate = {
    id: newId(),
    name: name.trim() || fileName.replace(/\.pdf$/i, ""),
    fileName,
    size: exact.byteLength,
    fieldCount: values.length,
    createdAt: now,
    updatedAt: now,
    bytes: exact,
  };
  await withStore("readwrite", (store) => store.put(template));
  return summaryOf(template);
}

export async function deleteTemplate(id: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(id));
}
