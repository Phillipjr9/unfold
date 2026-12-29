/**
 * The browser PDF tools. Shared by the tools hub and the homepage so the two
 * can never disagree about what exists.
 */
export type ToolId =
  | "editimage" | "merge" | "split" | "extract" | "remove" | "rearrange" | "rotate"
  | "resize" | "compress" | "pagenumbers" | "watermark" | "removewatermark"
  | "flatten" | "annotate" | "addimage" | "table" | "esign" | "fillform" | "createform"
  | "templates" | "bulkfill" | "extractdata" | "markup" | "redact" | "protect"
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
  | "Share"
  | "Protect";

export type ToolDef = {
  id: ToolId;
  title: string;
  blurb: string;
  category: ToolCategory;
  /** A picture in public/icons. */
  icon: string;
};

export const TOOLS: ToolDef[] = [
  { id: "editimage", title: "Edit Image", blurb: "Change the text in a JPG or PNG.", category: "Edit", icon: "edit-image.webp" },
  { id: "merge", title: "Merge PDF", blurb: "Combine several PDFs into one.", category: "Organize", icon: "merge.svg" },
  { id: "split", title: "Split PDF", blurb: "Split into one PDF per page.", category: "Organize", icon: "scissors.webp" },
  { id: "extract", title: "Extract Pages", blurb: "Keep only the pages you choose.", category: "Organize", icon: "bookmark-tabs.webp" },
  { id: "remove", title: "Remove Pages", blurb: "Delete pages from a PDF.", category: "Organize", icon: "trash.webp" },
  { id: "rearrange", title: "Rearrange Pages", blurb: "Reorder pages by number.", category: "Organize", icon: "shuffle.webp" },
  { id: "rotate", title: "Rotate PDF", blurb: "Turn a PDF, JPG, or PNG.", category: "Organize", icon: "rotate.webp" },
  { id: "resize", title: "Resize Pages", blurb: "Change page size to A4 or Letter.", category: "Organize", icon: "ruler.webp" },
  { id: "compress", title: "Compress PDF", blurb: "Re-render pages at a smaller size.", category: "Optimize", icon: "clamp.webp" },
  { id: "flatten", title: "Flatten PDF", blurb: "Turn pages into pictures so text can’t be selected.", category: "Optimize", icon: "picture.webp" },
  { id: "pagenumbers", title: "Add Page Numbers", blurb: "Stamp numbers on every page.", category: "Annotate", icon: "numbers.webp" },
  { id: "watermark", title: "Add Watermark", blurb: "Stamp text across a PDF, JPG, or PNG.", category: "Annotate", icon: "droplet.webp" },
  { id: "removewatermark", title: "Remove Watermark", blurb: "Cover common watermark areas.", category: "Annotate", icon: "sponge.webp" },
  { id: "annotate", title: "Annotate PDF", blurb: "Add a note box to a PDF, JPG, or PNG.", category: "Annotate", icon: "memo.webp" },
  { id: "addimage", title: "Add Image to PDF", blurb: "Place an image on a PDF, JPG, or PNG.", category: "Annotate", icon: "add-image.webp" },
  { id: "table", title: "Insert Table", blurb: "Add a simple table to the PDF.", category: "Annotate", icon: "table.svg" },
  { id: "esign", title: "eSign PDF", blurb: "Sign a PDF, JPG, or PNG.", category: "Sign", icon: "sign.webp" },
  { id: "fillform", title: "Fill Out PDF Form", blurb: "Fill AcroForm fields.", category: "Sign", icon: "clipboard.webp" },
  { id: "createform", title: "Create Fillable Form", blurb: "Add fields to any PDF.", category: "Sign", icon: "pencil.webp" },
  { id: "templates", title: "Form Templates", blurb: "Save and reuse blank forms.", category: "Sign", icon: "bookmark-tabs.webp" },
  { id: "bulkfill", title: "Bulk Fill Forms", blurb: "One filled PDF per spreadsheet row.", category: "Sign", icon: "table.svg" },
  { id: "extractdata", title: "Extract Form Data", blurb: "Read a filled form’s answers back out.", category: "Sign", icon: "files.webp" },
  { id: "markup", title: "Markup PDF", blurb: "Highlight, draw, arrow, box and note.", category: "Annotate", icon: "pencil.webp" },
  { id: "redact", title: "Redact PDF", blurb: "Burn black boxes over sensitive words.", category: "Protect", icon: "picture.webp" },
  { id: "protect", title: "Protect PDF", blurb: "Add or remove a password.", category: "Protect", icon: "lock.webp" },
  { id: "ocr", title: "OCR PDF", blurb: "Recognize text in scanned pages.", category: "Convert", icon: "ocr.webp" },
  { id: "pdf2word", title: "PDF to Word", blurb: "Export a clean DOCX.", category: "Convert", icon: "convert-pdf-word.svg" },
  { id: "pdf2txt", title: "PDF to TXT", blurb: "Export plain text.", category: "Convert", icon: "convert-pdf-txt.svg" },
  { id: "pdf2md", title: "PDF to Markdown", blurb: "Export Markdown.", category: "Convert", icon: "convert-pdf-md.svg" },
  { id: "pdf2csv", title: "PDF to CSV", blurb: "Export blocks as CSV rows.", category: "Convert", icon: "convert-pdf-csv.svg" },
  { id: "pdf2ppt", title: "PDF to PPT", blurb: "Turn pages into slides.", category: "Convert", icon: "convert-pdf-ppt.svg" },
  { id: "pdf2jpg", title: "PDF to JPG", blurb: "Download pages as JPGs.", category: "Convert", icon: "convert-pdf-jpg.svg" },
  { id: "pdf2png", title: "PDF to PNG", blurb: "Download pages as PNGs.", category: "Convert", icon: "convert-pdf-png.svg" },
  { id: "word2pdf", title: "Word to PDF", blurb: "Convert DOCX to PDF.", category: "Convert", icon: "convert-word-pdf.svg" },
  { id: "ppt2pdf", title: "PPT to PDF", blurb: "Convert PPTX to PDF.", category: "Convert", icon: "convert-ppt-pdf.svg" },
  { id: "excel2pdf", title: "Excel to PDF", blurb: "Convert XLSX to PDF.", category: "Convert", icon: "convert-excel-pdf.svg" },
  { id: "jpg2pdf", title: "JPG to PDF", blurb: "Make a PDF from JPGs.", category: "Convert", icon: "convert-jpg-pdf.svg" },
  { id: "png2pdf", title: "PNG to PDF", blurb: "Make a PDF from PNGs.", category: "Convert", icon: "convert-png-pdf.svg" },
  { id: "share", title: "Share File", blurb: "Send a PDF, JPG, or PNG to your apps.", category: "Share", icon: "share.webp" },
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
