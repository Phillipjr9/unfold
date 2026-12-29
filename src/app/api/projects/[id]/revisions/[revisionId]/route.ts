import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projects, revisions } from "@/db/schema";
import { getWorkspaceId, isUuid, jsonError, streamedJson } from "@/lib/server/http";
import { toRevisionSummary } from "@/lib/server/serialize";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string; revisionId: string }>;
};

export async function GET(request: Request, { params }: RouteContext) {
  const { id, revisionId } = await params;
  if (!isUuid(id) || !isUuid(revisionId)) {
    return jsonError("Version not found.", 404);
  }

  try {
    const workspaceId = getWorkspaceId(request);
    const [row] = await db
      .select({
        id: revisions.id,
        projectId: revisions.projectId,
        label: revisions.label,
        createdAt: revisions.createdAt,
        pages: revisions.pages,
      })
      .from(revisions)
      .innerJoin(projects, eq(projects.id, revisions.projectId))
      .where(
        and(
          eq(revisions.id, revisionId),
          eq(revisions.projectId, id),
          eq(projects.workspaceId, workspaceId),
        ),
      )
      .limit(1);

    if (!row) return jsonError("Version not found.", 404);
    return streamedJson({
      revision: { ...toRevisionSummary(row), pages: row.pages },
    });
  } catch (error) {
    console.error("[docunfold] loading revision failed", error);
    return jsonError("That version couldn’t be loaded right now.", 500);
  }
}
