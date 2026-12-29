import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { projectFiles, projects } from "@/db/schema";
import { getWorkspaceId, isUuid, jsonError, streamed } from "@/lib/server/http";
import { SOURCE_TYPES, UPLOAD_PIECE_BYTES } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

const SIGNATURES: Record<string, number[]> = {
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47],
};

export async function GET(request: Request, { params }: RouteContext) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError("Original file not found.", 404);

  try {
    const workspaceId = getWorkspaceId(request);
    const [row] = await db
      .select({ data: projectFiles.data, mimeType: projectFiles.mimeType, fileName: projects.fileName, fileSize: projects.fileSize })
      .from(projectFiles)
      .innerJoin(projects, eq(projects.id, projectFiles.projectId))
      .where(and(eq(projectFiles.projectId, id), eq(projects.workspaceId, workspaceId)))
      .limit(1);

    if (!row) return jsonError("Original file not found.", 404);

    const bytes = Buffer.from(row.data, "base64");
    // Still uploading, or the upload never finished.
    if (bytes.byteLength !== row.fileSize) return jsonError("Original file not found.", 404);
    const safeName = row.fileName.replace(/[^A-Za-z0-9._ -]/g, "_") || "document.pdf";

    return streamed(bytes, {
      "Content-Type": (SOURCE_TYPES as readonly string[]).includes(row.mimeType) ? row.mimeType : "application/pdf",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `inline; filename="${safeName}"`,
      "Cache-Control": "private, max-age=60",
    });
  } catch (error) {
    console.error("[docunfold] serving the original file failed", error);
    return jsonError("The original file couldn’t be loaded.", 500);
  }
}

/** Receives the next piece of a new document's file. Pieces arrive in order. */
export async function PUT(request: Request, { params }: RouteContext) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError("Document not found.", 404);
  const offset = Number(new URL(request.url).searchParams.get("offset"));

  try {
    const workspaceId = getWorkspaceId(request);
    const [row] = await db
      .select({ fileSize: projects.fileSize, mimeType: projectFiles.mimeType })
      .from(projectFiles)
      .innerJoin(projects, eq(projects.id, projectFiles.projectId))
      .where(and(eq(projectFiles.projectId, id), eq(projects.workspaceId, workspaceId)))
      .limit(1);
    if (!row) return jsonError("Document not found.", 404);

    const piece = Buffer.from(await request.arrayBuffer());
    const whole =
      Number.isInteger(offset) &&
      offset >= 0 &&
      offset % UPLOAD_PIECE_BYTES === 0 &&
      piece.byteLength > 0 &&
      piece.byteLength === Math.min(UPLOAD_PIECE_BYTES, row.fileSize - offset);
    if (!whole) return jsonError("That upload didn’t arrive cleanly. Try it again.", 400);
    // Pictures are served back with their type, so check they are what they say.
    if (offset === 0 && !(SIGNATURES[row.mimeType] ?? []).every((value, index) => piece[index] === value)) {
      return jsonError("That file doesn’t look like a picture DocUnfold can open.", 400);
    }

    const appended = await db
      .update(projectFiles)
      .set({ data: sql`${projectFiles.data} || ${piece.toString("base64")}` })
      .where(
        and(
          eq(projectFiles.projectId, id),
          sql`octet_length(${projectFiles.data}) = ${(offset / 3) * 4}`,
        ),
      )
      .returning({ projectId: projectFiles.projectId });
    if (appended.length === 0) return jsonError("That upload arrived out of order. Try it again.", 409);

    return Response.json({ ok: true });
  } catch (error) {
    console.error("[docunfold] storing the original file failed", error);
    return jsonError("DocUnfold couldn’t save that document. Please try again.", 500);
  }
}
