export const MAX_PAGES = 40;
export const MAX_FILE_BYTES = 12 * 1024 * 1024;

/**
 * A font catalog key. Legacy keys ("sans", "serif", "mono") remain valid, and
 * unknown PDF fonts are stored as a slugified custom key with the original
 * name kept in `fontName`, so nothing has to collapse to a generic family.
 */
export type FontKey = string;
export type BlockAlign = "left" | "center" | "right";

export type BlockStyle = {
  fontSize: number;
  fontFamily: FontKey;
  /** Original font name reported by the PDF, when it is not a catalog font. */
  fontName?: string;
  bold: boolean;
  italic: boolean;
  color: string;
  align: BlockAlign;
  lineHeight: number;
};

export type TextBlock = BlockStyle & {
  id: string;
  text: string;
  originalText: string;
  /** Position and size are expressed in PDF points at 100% zoom. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The sampled page colour behind this block, used when edited text is painted over the page. */
  background: string;
  isNew: boolean;
  edited: boolean;
  original: BlockStyle | null;
};

export type PageState = {
  id: string;
  /** Zero-based page index in the original PDF. `null` means a blank page created in Unfold. */
  sourcePageIndex: number | null;
  width: number;
  height: number;
  background: string;
  blocks: TextBlock[];
};

export type ProjectSummary = {
  id: string;
  title: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ProjectDetail = ProjectSummary & {
  pages: PageState[];
};

export type RevisionSummary = {
  id: string;
  projectId: string;
  label: string;
  createdAt: string;
};

export type RevisionDetail = RevisionSummary & {
  pages: PageState[];
};

export type AiScope = "document" | "selection";

export type AiBlockInput = {
  id: string;
  text: string;
  fontSize?: number;
  fontFamily?: string;
  fontName?: string;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: BlockAlign;
};

export type AiEdit = {
  blockId: string;
  text?: string;
  style?: Partial<BlockStyle>;
};

export type AskResponse = {
  edits: AiEdit[];
  message: string;
  engine: string;
  engineLabel: string;
  fallbackReason?: string | null;
};

export type AiStatus = {
  engine: string;
  label: string;
  generative: boolean;
  model: string | null;
  hint: string;
};
