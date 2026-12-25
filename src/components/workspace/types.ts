import type { AiEdit, BlockStyle } from "@/lib/types";

export type AiMessage = {
  role: "assistant" | "error";
  text: string;
  engine?: string;
  count?: number;
  note?: string | null;
  at: number;
};

export type BlockStylePatch = Partial<BlockStyle> & { width?: number };

/** One proposed change, with the text it would replace and whether it is ticked. */
export type AiProposalEdit = AiEdit & {
  /** The block's text when the proposal was made; stale edits are skipped on apply. */
  beforeText: string;
  /** Zero-based page the block sits on, for the review list. */
  pageIndex: number;
  accepted: boolean;
};

/**
 * Edits the AI has proposed but not applied. Nothing touches the document
 * until the person ticks the changes they want and applies the proposal.
 */
export type AiProposal = {
  instruction: string;
  message: string;
  engineLabel: string;
  fallbackReason?: string | null;
  edits: AiProposalEdit[];
  at: number;
};
