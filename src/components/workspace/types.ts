import type { BlockStyle } from "@/lib/types";

export type AiMessage = {
  role: "assistant" | "error";
  text: string;
  engine?: string;
  count?: number;
  note?: string | null;
  at: number;
};

export type BlockStylePatch = Partial<BlockStyle> & { width?: number };
