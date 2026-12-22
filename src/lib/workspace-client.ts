import { localFetch } from "@/lib/local-store";
import { NO_DATABASE, UPLOAD_PIECE_BYTES, type PageState, type ProjectSummary, type SourceType } from "@/lib/types";

export const WORKSPACE_HEADER = "x-unfold-workspace";
const STORAGE_KEY = "unfold_workspace_id";
const ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;

let memoryWorkspaceId: string | null = null;

function randomWorkspaceId(): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }
  return `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Returns the browser's private workspace namespace. It is a random storage
 * key, not an account: losing localStorage simply starts a new workspace.
 */
export function getWorkspaceId(): string {
  if (memoryWorkspaceId) return memoryWorkspaceId;
  if (typeof window === "undefined") return "unfold-shared";
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored && ID_PATTERN.test(stored)) {
      memoryWorkspaceId = stored;
      return stored;
    }
    const created = randomWorkspaceId();
    window.localStorage.setItem(STORAGE_KEY, created);
    memoryWorkspaceId = created;
    return created;
  } catch {
    memoryWorkspaceId = randomWorkspaceId();
    return memoryWorkspaceId;
  }
}

export function workspaceHeaders(initial?: HeadersInit): Headers {
  const headers = new Headers(initial);
  headers.set(WORKSPACE_HEADER, getWorkspaceId());
  return headers;
}

/** Longer bodies are sent gzipped: page data shrinks to about a tenth. */
const GZIP_ABOVE_CHARS = 1_000_000;

let keptHere = false;
/** True once the server has said it has no database: documents stay in this browser. */
export const savesInBrowser = () => keptHere;

export async function apiFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const documents = path.startsWith("/api/projects");
  if (documents && keptHere) return localFetch(path, init);

  const headers = workspaceHeaders(init.headers);
  let body = init.body;
  if (typeof body === "string") {
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    if (body.length > GZIP_ABOVE_CHARS && typeof CompressionStream !== "undefined") {
      const zipped = new Blob([body]).stream().pipeThrough(new CompressionStream("gzip"));
      body = await new Response(zipped).blob();
      headers.set("Content-Encoding", "gzip");
    }
  }
  const response = await fetch(path, { ...init, body, headers, cache: "no-store" });
  if (documents && response.status === 503) {
    const payload = (await response.clone().json().catch(() => null)) as { code?: unknown } | null;
    if (payload?.code === NO_DATABASE) {
      keptHere = true;
      return localFetch(path, init);
    }
  }
  return response;
}

export async function apiJson<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await apiFetch(path, init);
  const payload = (await response.json().catch(() => null)) as
    | { error?: unknown }
    | null;
  if (!response.ok) {
    throw new Error(
      typeof payload?.error === "string"
        ? payload.error
        : "Something went wrong. Please try again.",
    );
  }
  return payload as T;
}

/**
 * Saves a new document: its record first, then its file in pieces. If a piece
 * fails, the record is removed again.
 */
export async function createProject(
  details: { title: string; fileName: string; mimeType: SourceType; pages: PageState[] },
  file: ArrayBuffer,
): Promise<ProjectSummary> {
  const { project } = await apiJson<{ project: ProjectSummary }>("/api/projects", {
    method: "POST",
    body: JSON.stringify({ ...details, fileSize: file.byteLength }),
  });
  try {
    for (let offset = 0; offset < file.byteLength; offset += UPLOAD_PIECE_BYTES) {
      await apiJson(`/api/projects/${project.id}/file?offset=${offset}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: file.slice(offset, offset + UPLOAD_PIECE_BYTES),
      });
    }
  } catch (error) {
    await apiFetch(`/api/projects/${project.id}`, { method: "DELETE" }).catch(() => undefined);
    throw error;
  }
  return project;
}
