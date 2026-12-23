/**
 * The browser PDF tools. Shared by the tools hub and the homepage so the two
 * can never disagree about what exists.
 */
export type ToolId =
  | "editimage" | "merge" | "split" | "extract" | "remove" | "rearrange" | "rotate"
  | "resize" | "compress" | "pagenumbers" | "watermark" | "removewatermark"
  | "protect" | "annotate" | "addimage" | "table" | "esign" | "fillform"
  | "ocr" | "pdf2word" | "pdf2txt" | "pdf2md" | "pdf2csv" | "pdf2ppt"
  | "pdf2jpg" | "pdf2png" | "word2pdf" | "ppt2pdf" | "excel2pdf"
  | "jpg2pdf" | "png2pdf" | "share";

export type ToolCategory =
  | "Edit"
  | "Organize"
  | "Optimize"
  | "Annotate"
  | "Sign"
  | "Convert"
  | "Share";

export type ToolDef = {
  id: ToolId;
  title: string;
  blurb: string;
  category: ToolCategory;
};

export const TOOLS: ToolDef[] = [
  { id: "editimage", title: "Edit Image", blurb: "Change the text in a JPG or PNG.", category: "Edit" },
  { id: "merge", title: "Merge PDF", blurb: "Combine several PDFs into one.", category: "Organize" },
  { id: "split", title: "Split PDF", blurb: "Split into one PDF per page.", category: "Organize" },
  { id: "extract", title: "Extract Pages", blurb: "Keep only the pages you choose.", category: "Organize" },
  { id: "remove", title: "Remove Pages", blurb: "Delete pages from a PDF.", category: "Organize" },
  { id: "rearrange", title: "Rearrange Pages", blurb: "Reorder pages by number.", category: "Organize" },
  { id: "rotate", title: "Rotate PDF", blurb: "Turn a PDF, JPG, or PNG.", category: "Organize" },
  { id: "resize", title: "Resize Pages", blurb: "Change page size to A4 or Letter.", category: "Organize" },
  { id: "compress", title: "Compress PDF", blurb: "Re-render pages at a smaller size.", category: "Optimize" },
  { id: "protect", title: "Protect PDF", blurb: "Flatten pages so text can’t be selected.", category: "Optimize" },
  { id: "pagenumbers", title: "Add Page Numbers", blurb: "Stamp numbers on every page.", category: "Annotate" },
  { id: "watermark", title: "Add Watermark", blurb: "Stamp text across a PDF, JPG, or PNG.", category: "Annotate" },
  { id: "removewatermark", title: "Remove Watermark", blurb: "Cover common watermark areas.", category: "Annotate" },
  { id: "annotate", title: "Annotate PDF", blurb: "Add a note box to a PDF, JPG, or PNG.", category: "Annotate" },
  { id: "addimage", title: "Add Image to PDF", blurb: "Place an image on a PDF, JPG, or PNG.", category: "Annotate" },
  { id: "table", title: "Insert Table", blurb: "Add a simple table to the PDF.", category: "Annotate" },
  { id: "esign", title: "eSign PDF", blurb: "Sign a PDF, JPG, or PNG.", category: "Sign" },
  { id: "fillform", title: "Fill Out PDF Form", blurb: "Fill AcroForm fields.", category: "Sign" },
  { id: "ocr", title: "OCR PDF", blurb: "Recognize text in scanned pages.", category: "Convert" },
  { id: "pdf2word", title: "PDF to Word", blurb: "Export a clean DOCX.", category: "Convert" },
  { id: "pdf2txt", title: "PDF to TXT", blurb: "Export plain text.", category: "Convert" },
  { id: "pdf2md", title: "PDF to Markdown", blurb: "Export Markdown.", category: "Convert" },
  { id: "pdf2csv", title: "PDF to CSV", blurb: "Export blocks as CSV rows.", category: "Convert" },
  { id: "pdf2ppt", title: "PDF to PPT", blurb: "Turn pages into slides.", category: "Convert" },
  { id: "pdf2jpg", title: "PDF to JPG", blurb: "Download pages as JPGs.", category: "Convert" },
  { id: "pdf2png", title: "PDF to PNG", blurb: "Download pages as PNGs.", category: "Convert" },
  { id: "word2pdf", title: "Word to PDF", blurb: "Convert DOCX to PDF.", category: "Convert" },
  { id: "ppt2pdf", title: "PPT to PDF", blurb: "Convert PPTX to PDF.", category: "Convert" },
  { id: "excel2pdf", title: "Excel to PDF", blurb: "Convert XLSX to PDF.", category: "Convert" },
  { id: "jpg2pdf", title: "JPG to PDF", blurb: "Make a PDF from JPGs.", category: "Convert" },
  { id: "png2pdf", title: "PNG to PDF", blurb: "Make a PDF from PNGs.", category: "Convert" },
  { id: "share", title: "Share File", blurb: "Send a PDF, JPG, or PNG to your apps.", category: "Share" },
];

/** Tools that take a JPG or PNG as well as a PDF, and give the same back. */
export const PICTURE_TOOLS: ToolId[] = ["rotate", "watermark", "annotate", "addimage", "esign"];

export function isToolId(value: string | null): value is ToolId {
  return TOOLS.some((tool) => tool.id === value);
}

/** Deep link to one tool. The hash brings its panel into view. */
export function toolHref(id: ToolId): string {
  return `/tools?tool=${id}#tool-panel`;
}
