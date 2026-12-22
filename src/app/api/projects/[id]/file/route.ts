import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectFiles, projects } from "@/db/schema";
import { getWorkspaceId, isUuid, jsonError } from "@/lib/server/http";
import { SOURCE_TYPES } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError("Original file not found.", 404);

  try {
    const workspaceId = getWorkspaceId(request);
    const [row] = await db
      .select({ data: projectFiles.data, mimeType: projectFiles.mimeType, fileName: projects.fileName })
      .from(projectFiles)
      .innerJoin(projects, eq(projects.id, projectFiles.projectId))
      .where(and(eq(projectFiles.projectId, id), eq(projects.workspaceId, workspaceId)))
      .limit(1);

    if (!row) return jsonError("Original file not found.", 404);

    const bytes = Buffer.from(row.data, "base64");
    const safeName = row.fileName.replace(/[^A-Za-z0-9._ -]/g, "_") || "document.pdf";

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": (SOURCE_TYPES as readonly string[]).includes(row.mimeType) ? row.mimeType : "application/pdf",
        "X-Content-Type-Options": "nosniff",
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `inline; filename="${safeName}"`,
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch (error) {
    console.error("[unfold] serving the original file failed", error);
    return jsonError("The original file couldn’t be loaded.", 500);
  }
}
