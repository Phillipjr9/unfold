export const WORKSPACE_HEADER = "x-unfold-workspace";

const WORKSPACE_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A lightweight, cookie-free workspace key. The browser keeps a random id in
 * localStorage and sends it with each request; the server never trusts it as
 * anything more than a storage namespace.
 */
export function getWorkspaceId(request: Request): string {
  const fromHeader = request.headers.get(WORKSPACE_HEADER)?.trim() ?? "";
  return WORKSPACE_PATTERN.test(fromHeader) ? fromHeader : "unfold-shared";
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

export async function readJson(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected error";
}
