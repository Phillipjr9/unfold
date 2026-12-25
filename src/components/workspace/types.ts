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

/**
 * The word-level pieces of one block's text change. Unchanged runs are kept
 * verbatim; each changed run can be ticked or unticked on its own, so a
 * single date (or sentence) inside a long paragraph can be left alone.
 */
export type ProposalSegment =
  | { kind: "same"; text: string }
  | { kind: "change"; before: string; after: string; accepted: boolean };

/** One proposed change, with the text it would replace and whether it is ticked. */
export type AiProposalEdit = AiEdit & {
  /** The block's text when the proposal was made; stale edits are skipped on apply. */
  beforeText: string;
  /** Zero-based page the block sits on, for the review list. */
  pageIndex: number;
  /** Whether the block's style change (when it has one) is ticked. */
  accepted: boolean;
  /** Word-level pieces of the text change, when the block's text changes. */
  segments?: ProposalSegment[];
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
