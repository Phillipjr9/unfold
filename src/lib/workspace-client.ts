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

export async function apiFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = workspaceHeaders(init.headers);
  if (typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(path, { ...init, headers, cache: "no-store" });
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
