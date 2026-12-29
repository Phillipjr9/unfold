import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projects, revisions } from "@/db/schema";
import { createRevisionSchema } from "@/lib/schemas";
import {
  getWorkspaceId,
  isUuid,
  jsonError,
  readJson,
} from "@/lib/server/http";
import { toRevisionSummary } from "@/lib/server/serialize";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

async function ownsProject(projectId: string, workspaceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)))
    .limit(1);
  return Boolean(row);
}

export async function GET(request: Request, { params }: RouteContext) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError("Document not found.", 404);

  try {
    const workspaceId = getWorkspaceId(request);
    if (!(await ownsProject(id, workspaceId))) {
      return jsonError("Document not found.", 404);
    }

    const rows = await db
      .select({
        id: revisions.id,
        projectId: revisions.projectId,
        label: revisions.label,
        createdAt: revisions.createdAt,
      })
      .from(revisions)
      .where(eq(revisions.projectId, id))
      .orderBy(desc(revisions.createdAt))
      .limit(24);

    return Response.json({ revisions: rows.map(toRevisionSummary) });
  } catch (error) {
    console.error("[docunfold] listing revisions failed", error);
    return jsonError("Version history couldn’t be loaded right now.", 500);
  }
}

export async function POST(request: Request, { params }: RouteContext) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError("Document not found.", 404);

  const parsed = createRevisionSchema.safeParse(await readJson(request));
  if (!parsed.success) {
    return jsonError("That version snapshot wasn’t valid.", 400);
  }

  try {
    const workspaceId = getWorkspaceId(request);
    if (!(await ownsProject(id, workspaceId))) {
      return jsonError("Document not found.", 404);
    }

    const [row] = await db
      .insert(revisions)
      .values({ projectId: id, label: parsed.data.label, pages: parsed.data.pages })
      .returning({
        id: revisions.id,
        projectId: revisions.projectId,
        label: revisions.label,
        createdAt: revisions.createdAt,
      });

    return Response.json({ revision: toRevisionSummary(row) }, { status: 201 });
  } catch (error) {
    console.error("[docunfold] creating revision failed", error);
    return jsonError("That version couldn’t be saved.", 500);
  }
}
