import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { patchProjectSchema } from "@/lib/schemas";
import {
  getWorkspaceId,
  isUuid,
  jsonError,
  readJson,
  streamedJson,
} from "@/lib/server/http";
import { toProjectSummary } from "@/lib/server/serialize";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError("Document not found.", 404);

  try {
    const workspaceId = getWorkspaceId(request);
    const [row] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.workspaceId, workspaceId)))
      .limit(1);

    if (!row) return jsonError("Document not found.", 404);
    return streamedJson({
      project: { ...toProjectSummary(row), pages: row.pages },
    });
  } catch (error) {
    console.error("[docunfold] loading project failed", error);
    return jsonError("That document couldn’t be opened right now.", 500);
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError("Document not found.", 404);

  const parsed = patchProjectSchema.safeParse(await readJson(request));
  if (!parsed.success) {
    return jsonError("Those document changes weren’t valid.", 400);
  }

  const workspaceId = getWorkspaceId(request);
  const updates: Partial<typeof projects.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (parsed.data.title !== undefined) updates.title = parsed.data.title;
  if (parsed.data.pages !== undefined) {
    updates.pages = parsed.data.pages;
    updates.pageCount = parsed.data.pages.length;
  }

  try {
    const [row] = await db
      .update(projects)
      .set(updates)
      .where(and(eq(projects.id, id), eq(projects.workspaceId, workspaceId)))
      // Not the pages: the editor already has them, and they can be large.
      .returning({
        id: projects.id,
        title: projects.title,
        fileName: projects.fileName,
        fileSize: projects.fileSize,
        pageCount: projects.pageCount,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
      });

    if (!row) return jsonError("Document not found.", 404);
    return Response.json({ project: toProjectSummary(row) });
  } catch (error) {
    console.error("[docunfold] saving project failed", error);
    return jsonError("DocUnfold couldn’t save that change.", 500);
  }
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError("Document not found.", 404);

  try {
    const workspaceId = getWorkspaceId(request);
    const deleted = await db
      .delete(projects)
      .where(and(eq(projects.id, id), eq(projects.workspaceId, workspaceId)))
      .returning({ id: projects.id });

    if (deleted.length === 0) return jsonError("Document not found.", 404);
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[docunfold] deleting project failed", error);
    return jsonError("That document couldn’t be deleted right now.", 500);
  }
}
