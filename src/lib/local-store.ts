/**
 * Where documents go when the server has no database: this browser. It answers
 * the same /api/projects requests the server would, so the editor, its version
 * history, and the tools work the same either way.
 */
import type { PageState, ProjectSummary, RevisionSummary, SourceType } from "@/lib/types";

type Project = ProjectSummary & {
  mimeType: SourceType;
  pages: PageState[];
  /** How much of the file has arrived. */
  stored: number;
};
type Revision = RevisionSummary & { pages: PageState[] };
type Body = {
  title: string;
  fileName: string;
  fileSize: number;
  mimeType: SourceType;
  pages: PageState[];
  label: string;
};
type Stores = Record<"projects" | "files" | "revisions", IDBObjectStore>;

const REVISIONS_KEPT = 24;

const newId = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const ask = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function open(): Promise<IDBDatabase> {
  const request = indexedDB.open("unfold-documents", 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore("projects", { keyPath: "id" });
    request.result.createObjectStore("files");
    request.result.createObjectStore("revisions", { keyPath: "id" }).createIndex("projectId", "projectId");
  };
  return ask(request);
}

/** Runs `work` in one transaction and waits until it's on disk. */
async function transact<T>(mode: IDBTransactionMode, work: (stores: Stores) => Promise<T>): Promise<T> {
  const database = await open();
  try {
    const transaction = database.transaction(["projects", "files", "revisions"], mode);
    const committed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const [result] = await Promise.all([
      work({
        projects: transaction.objectStore("projects"),
        files: transaction.objectStore("files"),
        revisions: transaction.objectStore("revisions"),
      }),
      committed,
    ]);
    return result;
  } finally {
    database.close();
  }
}

const summary = ({ id, title, fileName, fileSize, pageCount, createdAt, updatedAt }: Project): ProjectSummary => ({
  id,
  title,
  fileName,
  fileSize,
  pageCount,
  createdAt,
  updatedAt,
});

const revisionSummary = ({ id, projectId, label, createdAt }: Revision): RevisionSummary => ({
  id,
  projectId,
  label,
  createdAt,
});

const missing = () => Response.json({ error: "Document not found." }, { status: 404 });

/** Only database requests may be awaited here, or the transaction closes early. */
async function answer(stores: Stores, path: string, init: RequestInit): Promise<Response> {
  const [, , id, part, revisionId] = new URL(path, "http://local").pathname.split("/").filter(Boolean);
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as Body) : null;
  const now = new Date().toISOString();

  if (!id) {
    if (method === "POST" && body) {
      const { title, fileName, fileSize, mimeType, pages } = body;
      const project: Project = {
        id: newId(),
        title,
        fileName,
        fileSize,
        mimeType,
        pages,
        pageCount: pages.length,
        stored: 0,
        createdAt: now,
        updatedAt: now,
      };
      const label = mimeType === "application/pdf" ? "Imported from PDF" : "Imported from a picture";
      await ask(stores.projects.add(project));
      await ask(stores.revisions.add({ id: newId(), projectId: project.id, label, pages, createdAt: now }));
      return Response.json({ project: summary(project) }, { status: 201 });
    }
    const all = (await ask(stores.projects.getAll())) as Project[];
    const projects = all
      .filter((project) => project.stored === project.fileSize)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 40)
      .map(summary);
    return Response.json({ projects });
  }

  const project = (await ask(stores.projects.get(id))) as Project | undefined;
  if (!project) return missing();

  if (part === "file") {
    const before = (await ask(stores.files.get(id))) as ArrayBuffer | undefined;
    if (method !== "PUT") {
      return before ? new Response(before, { headers: { "Content-Type": project.mimeType } }) : missing();
    }
    const piece = new Uint8Array(init.body as ArrayBuffer);
    const data = new Uint8Array((before?.byteLength ?? 0) + piece.byteLength);
    if (before) data.set(new Uint8Array(before));
    data.set(piece, before?.byteLength ?? 0);
    await ask(stores.files.put(data.buffer, id));
    await ask(stores.projects.put({ ...project, stored: data.byteLength }));
    return Response.json({ ok: true });
  }

  if (part === "revisions") {
    const all = (await ask(stores.revisions.index("projectId").getAll(id))) as Revision[];
    all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (revisionId) {
      const found = all.find((revision) => revision.id === revisionId);
      return found ? Response.json({ revision: { ...revisionSummary(found), pages: found.pages } }) : missing();
    }
    if (method === "POST" && body) {
      const revision: Revision = { id: newId(), projectId: id, label: body.label, pages: body.pages, createdAt: now };
      await ask(stores.revisions.add(revision));
      for (const old of all.slice(REVISIONS_KEPT - 1)) await ask(stores.revisions.delete(old.id));
      return Response.json({ revision: revisionSummary(revision) }, { status: 201 });
    }
    return Response.json({ revisions: all.slice(0, REVISIONS_KEPT).map(revisionSummary) });
  }

  if (method === "DELETE") {
    const keys = await ask(stores.revisions.index("projectId").getAllKeys(id));
    for (const key of keys) await ask(stores.revisions.delete(key));
    await ask(stores.files.delete(id));
    await ask(stores.projects.delete(id));
    return Response.json({ ok: true });
  }

  if (method === "PATCH" && body) {
    const next: Project = {
      ...project,
      title: body.title ?? project.title,
      pages: body.pages ?? project.pages,
      pageCount: body.pages?.length ?? project.pageCount,
      updatedAt: now,
    };
    await ask(stores.projects.put(next));
    return Response.json({ project: summary(next) });
  }

  return Response.json({ project: { ...summary(project), pages: project.pages } });
}

export async function localFetch(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    const mode = !init.method || init.method === "GET" ? "readonly" : "readwrite";
    return await transact(mode, (stores) => answer(stores, path, init));
  } catch (error) {
    console.error("[docunfold] browser storage failed", error);
    return Response.json(
      { error: "Your browser couldn’t store that. Free up some space and try again." },
      { status: 500 },
    );
  }
}
