import type { Metadata } from "next";
import { Workspace } from "@/components/workspace/Workspace";

export const metadata: Metadata = {
  title: "Workspace",
  description:
    "Open a PDF, JPEG, or PNG, edit its paragraphs in place in matching fonts, direct changes with AI, and export.",
};

export default function WorkspacePage() {
  return <Workspace />;
}
