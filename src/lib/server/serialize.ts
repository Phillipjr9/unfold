import type { ProjectSummary, RevisionSummary } from "@/lib/types";

type ProjectSummaryRow = {
  id: string;
  title: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  createdAt: Date;
  updatedAt: Date;
};

type RevisionSummaryRow = {
  id: string;
  projectId: string;
  label: string;
  createdAt: Date;
};

export function toProjectSummary(row: ProjectSummaryRow): ProjectSummary {
  return {
    id: row.id,
    title: row.title,
    fileName: row.fileName,
    fileSize: row.fileSize,
    pageCount: row.pageCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toRevisionSummary(row: RevisionSummaryRow): RevisionSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    label: row.label,
    createdAt: row.createdAt.toISOString(),
  };
}
