import { gunzipSync } from "node:zlib";
import { NO_DATABASE } from "@/lib/types";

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

/** Far above any real document, so a tiny gzip bomb can't exhaust memory. */
const MAX_INFLATED_BYTES = 64 * 1024 * 1024;

/** Tells the editor to keep documents in the browser instead. */
export function noDatabase(): Response {
  return Response.json({ error: "This site has no database.", code: NO_DATABASE }, { status: 503 });
}

export async function readJson(request: Request): Promise<unknown | null> {
  try {
    let bytes: Buffer = Buffer.from(await request.arrayBuffer());
    // The browser gzips large bodies to fit under hosts' request limits.
    // Looking at the bytes also copes with a proxy that has already unpacked them.
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      bytes = gunzipSync(bytes, { maxOutputLength: MAX_INFLATED_BYTES });
    }
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * A response sent as a stream. Serverless hosts cap the size of ordinary
 * responses (4.5 MB on Vercel) but not of streamed ones.
 */
export function streamed(bytes: Uint8Array, headers: HeadersInit): Response {
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) return controller.close();
      controller.enqueue(bytes.subarray(offset, (offset += 256 * 1024)));
    },
  });
  return new Response(body, { headers });
}

export function streamedJson(value: unknown): Response {
  return streamed(new TextEncoder().encode(JSON.stringify(value)), {
    "Content-Type": "application/json",
  });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected error";
}
