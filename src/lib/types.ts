/** The error code of a server that has nowhere to keep documents. */
export const NO_DATABASE = "no-database";

export const MAX_PAGES = 40;
export const MAX_FILE_BYTES = 12 * 1024 * 1024;
/**
 * Files upload in pieces this size, so that no request outgrows a serverless
 * host's limit (4.5 MB on Vercel). It must stay a multiple of 3, so that the
 * pieces' base64 forms join into the base64 of the whole file.
 */
export const UPLOAD_PIECE_BYTES = 3 * 1024 * 1024;
/** The kinds of file the editor opens. */
export const SOURCE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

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
  /** The font's own family name, as the imported file calls it. */
  fontName?: string;
  /** The imported PDF's font for this text, by its name inside the file. */
  docFont?: string;
  /** Extra space between letters, in em, when the original was tracked. */
  letterSpacing?: number;
  /**
   * Library families found plausible for this picture text when it was read,
   * best first, the block's own face included. At paint time each is laid over
   * the printed words again, and the one that fits is the one new words use.
   */
  candidates?: string[];
  bold: boolean;
  italic: boolean;
  color: string;
  align: BlockAlign;
  lineHeight: number;
  /** The width of the printed words, for a block read from a picture. */
  width?: number;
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
  /** The text was read from a picture, so changing it repaints the picture. */
  ocr?: boolean;
  /** This block sits in a signature area (label, signer name, title, or date), so an instruction about the signature can find it in any kind of file. */
  signature?: boolean;
  /** A block read from a picture: where its printed words were, line by line, whenever the block's own box has moved from there. */
  printed?: TextLine[];
  /** The size chosen when a picture's words were given another font. */
  autoSize?: number;
  /** How far a line read from a picture is tilted, in degrees clockwise. */
  angle?: number;
  /** A paragraph printed flush on both sides, so changed lines are set that way. */
  justified?: boolean;
  /** Where the column the text wraps in ends, when it is wider than what was printed. */
  column?: number;
  /** A PDF's text set with kerning, which the PDF's own copy of the font has lost. */
  kerned?: boolean;
  /** The size the text is set at where it was shrunk to stay in its place, when that is smaller than `fontSize`. */
  fittedSize?: number;
  /** How large the letters are drawn, where that is not `fontSize`; only set while a page is laid out. */
  displaySize?: number;
  /** Where a frame or a panel's edge stops longer words; only set while a picture is laid out. */
  limit?: { left: number; right: number };
  /** A block read from a picture whose new words are set afresh in their place, over all of what was printed there. */
  reset?: boolean;
  /**
   * The text as printed, line by line, for placing selectable text on export.
   */
  lines?: TextLine[];
  /** Words of a picture's own text set as they were printed, where the page has moved since: where the block was printed. */
  asPrinted?: { x: number; y: number; width: number; height: number };
};

export type TextLine = {
  text: string;
  x: number;
  /** The baseline at `x`. */
  baseline: number;
  width: number;
  /** For a line read from a picture: the bounds of its ink, */
  top?: number;
  height?: number;
  /** where each word's ink is, so unchanged words can keep their own pixels, and a word set apart is known, */
  words?: Array<{ text: string; x: number; width: number; style?: { bold?: boolean; italic?: boolean } }>;
  /** and where a row of dot leaders beside it starts and ends. */
  leader?: [number, number];
  /** For a PDF line that starts with a bullet set apart: where its words start. */
  lead?: number;
  /** For a PDF line: its underlines and highlights, */
  rules?: TextRule[];
  /** and its words that are a colour of their own, by position in the line. */
  tints?: Array<{ word: number; color: string }>;
};

/**
 * A bar or a fill along a printed line, from one x to another. `top` and
 * `bottom` are measured down from the baseline, in ems.
 */
export type TextRule = {
  from: number;
  to: number;
  top: number;
  bottom: number;
  color: string;
  /** An underline that was broken where descenders cross it. */
  skips?: boolean;
};

export type PageState = {
  id: string;
  /** Zero-based page index in the original PDF. `null` means a blank page created in DocUnfold. */
  sourcePageIndex: number | null;
  /** A page of a PDF that is a picture of its words: drawn again where anything on it changes, as a picture is. */
  pictured?: boolean;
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
  docFont?: string;
  /** What the block is drawn in, for example "Lora Bold". */
  font?: string;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: BlockAlign;
  /** The block belongs to a signature area; see TextBlock.signature. */
  signature?: boolean;
  /** Zero-based page the block sits on, when the caller knows it (document answers cite it). */
  pageIndex?: number;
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
  hint: string;
};
