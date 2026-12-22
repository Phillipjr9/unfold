import type { Metadata } from "next";
import { Workspace } from "@/components/workspace/Workspace";

export const metadata: Metadata = {
  title: "Workspace",
  description:
    "Upload a text-based PDF, edit its paragraphs in place, direct changes with AI, and export to PDF, Word, Markdown, or text.",
};

export default function WorkspacePage() {
  return <Workspace />;
}
