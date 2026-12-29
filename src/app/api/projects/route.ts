import { and, desc, eq, inArray, lt, not, sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";
import { projectFiles, projects, revisions } from "@/db/schema";
import { createProjectSchema } from "@/lib/schemas";
import {
  getWorkspaceId,
  jsonError,
  noDatabase,
  readJson,
} from "@/lib/server/http";
import { toProjectSummary } from "@/lib/server/serialize";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** True once every piece of a document's file has arrived (see the file route). */
const fileComplete = sql`octet_length(${projectFiles.data}) = (${projects.fileSize} + 2) / 3 * 4`;

/** Drops records whose upload never finished, such as from a closed tab. */
async function discardAbandonedUploads(workspaceId: string) {
  const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const abandoned = db
    .select({ id: projectFiles.projectId })
    .from(projectFiles)
    .innerJoin(projects, eq(projects.id, projectFiles.projectId))
    .where(and(eq(projects.workspaceId, workspaceId), lt(projects.createdAt, anHourAgo), not(fileComplete)));
  await db.delete(projects).where(inArray(projects.id, abandoned));
}

export async function GET(request: Request) {
  if (!hasDatabase()) return noDatabase();
  const workspaceId = getWorkspaceId(request);
  try {
    const rows = await db
      .select({
        id: projects.id,
        title: projects.title,
        fileName: projects.fileName,
        fileSize: projects.fileSize,
        pageCount: projects.pageCount,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
      })
      .from(projects)
      .innerJoin(projectFiles, eq(projectFiles.projectId, projects.id))
      .where(and(eq(projects.workspaceId, workspaceId), fileComplete))
      .orderBy(desc(projects.updatedAt))
      .limit(40);

    return Response.json({ projects: rows.map(toProjectSummary) });
  } catch (error) {
    console.error("[docunfold] listing projects failed", error);
    return jsonError("Your workspace couldn’t be loaded right now.", 500);
  }
}

export async function POST(request: Request) {
  if (!hasDatabase()) return noDatabase();
  const workspaceId = getWorkspaceId(request);
  const parsed = createProjectSchema.safeParse(await readJson(request));
  if (!parsed.success) {
    const tooBig = parsed.error.issues.some(
      (issue) => issue.path[0] === "fileSize" && issue.code === "too_big",
    );
    return jsonError(
      tooBig
        ? "That file is larger than the 12 MB limit."
        : "That file didn’t import cleanly. Try it again.",
      tooBig ? 413 : 400,
    );
  }

  const data = parsed.data;

  try {
    await discardAbandonedUploads(workspaceId);
    const created = await db.transaction(async (tx) => {
      const [project] = await tx
        .insert(projects)
        .values({
          workspaceId,
          title: data.title,
          fileName: data.fileName,
          fileSize: data.fileSize,
          pageCount: data.pages.length,
          pages: data.pages,
        })
        .returning({
          id: projects.id,
          title: projects.title,
          fileName: projects.fileName,
          fileSize: projects.fileSize,
          pageCount: projects.pageCount,
          createdAt: projects.createdAt,
          updatedAt: projects.updatedAt,
        });

      // Filled in by the file route as the pieces arrive.
      await tx.insert(projectFiles).values({
        projectId: project.id,
        mimeType: data.mimeType,
        data: "",
      });

      await tx.insert(revisions).values({
        projectId: project.id,
        label: data.mimeType === "application/pdf" ? "Imported from PDF" : "Imported from a picture",
        pages: data.pages,
      });

      return project;
    });

    return Response.json({ project: toProjectSummary(created) }, { status: 201 });
  } catch (error) {
    console.error("[docunfold] creating project failed", error);
    return jsonError("DocUnfold couldn’t save that document. Please try again.", 500);
  }
}
