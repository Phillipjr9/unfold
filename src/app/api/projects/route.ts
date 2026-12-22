import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectFiles, projects, revisions } from "@/db/schema";
import { createProjectSchema } from "@/lib/schemas";
import {
  getWorkspaceId,
  jsonError,
  readJson,
} from "@/lib/server/http";
import { toProjectSummary } from "@/lib/server/serialize";
import { MAX_FILE_BYTES } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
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
      .where(eq(projects.workspaceId, workspaceId))
      .orderBy(desc(projects.updatedAt))
      .limit(40);

    return Response.json({ projects: rows.map(toProjectSummary) });
  } catch (error) {
    console.error("[unfold] listing projects failed", error);
    return jsonError("Your workspace couldn’t be loaded right now.", 500);
  }
}

export async function POST(request: Request) {
  const workspaceId = getWorkspaceId(request);
  const parsed = createProjectSchema.safeParse(await readJson(request));
  if (!parsed.success) {
    const tooBig = parsed.error.issues.some((issue) =>
      issue.path.includes("fileBase64"),
    );
    return jsonError(
      tooBig
        ? "That PDF is larger than the 12 MB limit."
        : "That file didn’t import cleanly. Try the PDF again.",
      tooBig ? 413 : 400,
    );
  }

  const data = parsed.data;
  const fileBytes = Buffer.from(data.fileBase64, "base64");
  if (fileBytes.byteLength === 0) {
    return jsonError("The uploaded file was empty.", 400);
  }
  if (fileBytes.byteLength > MAX_FILE_BYTES) {
    return jsonError("That PDF is larger than the 12 MB limit.", 413);
  }

  try {
    const created = await db.transaction(async (tx) => {
      const [project] = await tx
        .insert(projects)
        .values({
          workspaceId,
          title: data.title,
          fileName: data.fileName,
          fileSize: fileBytes.byteLength,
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

      await tx.insert(projectFiles).values({
        projectId: project.id,
        mimeType: "application/pdf",
        data: data.fileBase64,
      });

      await tx.insert(revisions).values({
        projectId: project.id,
        label: "Imported from PDF",
        pages: data.pages,
      });

      return project;
    });

    return Response.json({ project: toProjectSummary(created) }, { status: 201 });
  } catch (error) {
    console.error("[unfold] creating project failed", error);
    return jsonError("Unfold couldn’t save that document. Please try again.", 500);
  }
}
