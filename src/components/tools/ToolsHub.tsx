"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Download,
  FileText,
  Upload,
} from "lucide-react";
import { Brand } from "@/components/Brand";
import { cn, fileStem } from "@/lib/format";
import { exportDocument } from "@/lib/pdf/export";
import { analyzePdf, renderPdfPages } from "@/lib/pdf/import";
import {
  addImageToPdf,
  addPageNumbers,
  addWatermark,
  annotatePdf,
  coverWatermark,
  downloadBytes,
  downloadText,
  extractPages,
  fillForm,
  insertTablePdf,
  listFormFields,
  mergePdfs,
  parsePageNumbers,
  readFileBuffer,
  removePages,
  reorderPages,
  resizePdf,
  rotatePdf,
  signPdf,
  splitPdf,
} from "@/lib/tools/helpers";
import { apiJson } from "@/lib/workspace-client";

type ToolId =
  | "merge" | "split" | "extract" | "remove" | "rearrange" | "rotate"
  | "resize" | "compress" | "pagenumbers" | "watermark" | "removewatermark"
  | "protect" | "annotate" | "addimage" | "table" | "esign" | "fillform"
  | "ocr" | "pdf2word" | "pdf2txt" | "pdf2md" | "pdf2csv" | "pdf2ppt"
  | "pdf2jpg" | "pdf2png" | "word2pdf" | "ppt2pdf" | "excel2pdf"
  | "jpg2pdf" | "png2pdf" | "share";

type ToolDef = { id: ToolId; title: string; blurb: string; category: string };

const TOOLS: ToolDef[] = [
  { id: "merge", title: "Merge PDF", blurb: "Combine several PDFs into one.", category: "Organize" },
  { id: "split", title: "Split PDF", blurb: "Split into one PDF per page.", category: "Organize" },
  { id: "extract", title: "Extract Pages", blurb: "Keep only the pages you choose.", category: "Organize" },
  { id: "remove", title: "Remove Pages", blurb: "Delete pages from a PDF.", category: "Organize" },
  { id: "rearrange", title: "Rearrange Pages", blurb: "Reorder pages by number.", category: "Organize" },
  { id: "rotate", title: "Rotate PDF", blurb: "Rotate every page.", category: "Organize" },
  { id: "resize", title: "Resize Pages", blurb: "Change page size to A4 or Letter.", category: "Organize" },
  { id: "compress", title: "Compress PDF", blurb: "Re-render pages at a smaller size.", category: "Optimize" },
  { id: "protect", title: "Protect PDF", blurb: "Flatten pages so text can’t be selected.", category: "Optimize" },
  { id: "pagenumbers", title: "Add Page Numbers", blurb: "Stamp numbers on every page.", category: "Annotate" },
  { id: "watermark", title: "Add Watermark", blurb: "Add a diagonal text watermark.", category: "Annotate" },
  { id: "removewatermark", title: "Remove Watermark", blurb: "Cover common watermark areas.", category: "Annotate" },
  { id: "annotate", title: "Annotate PDF", blurb: "Add a note box to each page.", category: "Annotate" },
  { id: "addimage", title: "Add Image to PDF", blurb: "Place an image on the first page.", category: "Annotate" },
  { id: "table", title: "Insert Table", blurb: "Add a simple table to the PDF.", category: "Annotate" },
  { id: "esign", title: "eSign PDF", blurb: "Draw a signature and place it.", category: "Sign" },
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
  { id: "share", title: "Share PDF", blurb: "Save and copy a workspace link.", category: "Share" },
];

function getErrorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Something went wrong. Please try again.";
}

function ToolButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-2xl border p-4 text-left transition-colors",
        active ? "border-flame bg-flame/[0.07]" : "border-ink/10 bg-paper-3 hover:border-ink/30",
      )}
    >
      {children}
    </button>
  );
}

export function ToolsHub() {
  const [activeTool, setActiveTool] = useState<ToolId>("merge");
  const [files, setFiles] = useState<File[]>([]);
  const [secondFiles, setSecondFiles] = useState<File[]>([]);
  const [option, setOption] = useState("");
  const [option2, setOption2] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);
  const [formFields, setFormFields] = useState<Array<{ name: string; type: string }>>([]);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const signatureRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const activeDef = useMemo(() => TOOLS.find((t) => t.id === activeTool) ?? TOOLS[0], [activeTool]);
  const categories = useMemo(() => [...new Set(TOOLS.map((t) => t.category))], []);

  const resetTool = (id: ToolId) => {
    setActiveTool(id);
    setFiles([]);
    setSecondFiles([]);
    setOption("");
    setOption2("");
    setMessage(null);
    setFormFields([]);
    setFormValues({});
  };

  const pickFiles = (list: FileList | null, setter: (f: File[]) => void) => {
    if (!list) return;
    setter([...list]);
  };

  const run = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const first = files[0];
      const name = first ? fileStem(first.name) : "unfold-tool";
      const buffer = first ? await readFileBuffer(first) : null;

      switch (activeTool) {
        case "merge": {
          if (files.length < 2) throw new Error("Choose at least two PDFs to merge.");
          const bytes = await mergePdfs(files);
          downloadBytes(bytes, "merged.pdf");
          setMessage({ kind: "success", text: `Merged ${files.length} PDFs.` });
          break;
        }
        case "split": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const parts = await splitPdf(buffer);
          const { default: JSZip } = await import("jszip");
          const zip = new JSZip();
          for (const part of parts) zip.file(part.name, part.bytes);
          const blob = await zip.generateAsync({ type: "uint8array" });
          downloadBytes(blob, `${name}-split.zip`, "application/zip");
          setMessage({ kind: "success", text: `Split into ${parts.length} PDFs.` });
          break;
        }
        case "extract": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const { PDFDocument } = await import("pdf-lib");
          const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
          const keep = parsePageNumbers(option || "1", src.getPageCount());
          if (keep.length === 0) throw new Error("No valid pages in that list.");
          const bytes = await extractPages(buffer, keep);
          downloadBytes(bytes, `${name}-extracted.pdf`);
          setMessage({ kind: "success", text: `Extracted ${keep.length} pages.` });
          break;
        }
        case "remove": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const { PDFDocument } = await import("pdf-lib");
          const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
          const remove = parsePageNumbers(option || "1", src.getPageCount());
          const bytes = await removePages(buffer, remove);
          downloadBytes(bytes, `${name}-removed.pdf`);
          setMessage({ kind: "success", text: `Removed ${remove.length} pages.` });
          break;
        }
        case "rearrange": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const { PDFDocument } = await import("pdf-lib");
          const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
          const order = parsePageNumbers(option || "1", src.getPageCount());
          const bytes = await reorderPages(buffer, order);
          downloadBytes(bytes, `${name}-reordered.pdf`);
          setMessage({ kind: "success", text: "Pages reordered." });
          break;
        }
        case "rotate": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const degreesValue = Number(option || "90");
          const bytes = await rotatePdf(buffer, degreesValue);
          downloadBytes(bytes, `${name}-rotated.pdf`);
          setMessage({ kind: "success", text: `Rotated by ${degreesValue}°.` });
          break;
        }
        case "resize": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const preset = option || "a4";
          const size = preset === "letter" ? { w: 612, h: 792 } : preset === "a5" ? { w: 420, h: 595 } : { w: 595, h: 842 };
          const bytes = await resizePdf(buffer, size.w, size.h);
          downloadBytes(bytes, `${name}-resized.pdf`);
          setMessage({ kind: "success", text: `Resized to ${preset.toUpperCase()}.` });
          break;
        }
        case "compress":
        case "protect": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const analyzed = await analyzePdf(buffer);
          const images: Record<number, string> = {};
          for (const [index, page] of analyzed.pages.entries()) {
            if (page.sourcePageIndex !== null) images[page.sourcePageIndex] = "";
          }
          const rendered = await renderPdfPages(buffer, analyzed.pages.map((p) => p.sourcePageIndex).filter((i): i is number => i !== null));
          Object.assign(images, rendered);
          await exportDocument({ pages: analyzed.pages, images, title: name, format: "pdf" });
          setMessage({ kind: "success", text: activeTool === "protect" ? "Flattened PDF downloaded — text is no longer selectable." : "Compressed PDF downloaded." });
          break;
        }
        case "pagenumbers": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const bytes = await addPageNumbers(buffer, option || "bottom-center");
          downloadBytes(bytes, `${name}-numbered.pdf`);
          setMessage({ kind: "success", text: "Page numbers added." });
          break;
        }
        case "watermark": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const bytes = await addWatermark(buffer, option || "DRAFT");
          downloadBytes(bytes, `${name}-watermarked.pdf`);
          setMessage({ kind: "success", text: "Watermark added." });
          break;
        }
        case "removewatermark": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const bytes = await coverWatermark(buffer);
          downloadBytes(bytes, `${name}-cleaned.pdf`);
          setMessage({ kind: "info", text: "Covered the most common watermark areas. For stubborn watermarks, use Annotate to cover them precisely." });
          break;
        }
        case "annotate": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const bytes = await annotatePdf(buffer, option || "Note");
          downloadBytes(bytes, `${name}-annotated.pdf`);
          setMessage({ kind: "success", text: "Annotation added." });
          break;
        }
        case "addimage": {
          if (!buffer || secondFiles.length === 0) throw new Error("Choose a PDF and an image.");
          const bytes = await addImageToPdf(buffer, secondFiles[0]);
          downloadBytes(bytes, `${name}-with-image.pdf`);
          setMessage({ kind: "success", text: "Image added to the first page." });
          break;
        }
        case "table": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const rows = (option || "Name,Value\nAlpha,1\nBeta,2").split("\n").map((line) => line.split(",").map((c) => c.trim()));
          const bytes = await insertTablePdf(buffer, rows);
          downloadBytes(bytes, `${name}-table.pdf`);
          setMessage({ kind: "success", text: "Table added." });
          break;
        }
        case "esign": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const canvas = signatureRef.current;
          if (!canvas) throw new Error("Draw your signature first.");
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
          if (!blob) throw new Error("Couldn’t capture the signature.");
          const sigBuffer = await blob.arrayBuffer();
          const bytes = await signPdf(buffer, sigBuffer);
          downloadBytes(bytes, `${name}-signed.pdf`);
          setMessage({ kind: "success", text: "Signed PDF downloaded. Use Share PDF to send it on." });
          break;
        }
        case "fillform": {
          if (!buffer) throw new Error("Choose a PDF first.");
          if (formFields.length === 0) {
            const fields = await listFormFields(buffer);
            setFormFields(fields);
            setMessage({ kind: "info", text: fields.length > 0 ? `Found ${fields.length} form fields. Fill them and run again.` : "No AcroForm fields were found in this PDF. You can still add text in the workspace editor." });
            break;
          }
          const bytes = await fillForm(buffer, formValues);
          downloadBytes(bytes, `${name}-filled.pdf`);
          setMessage({ kind: "success", text: "Filled PDF downloaded." });
          break;
        }
        case "ocr": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const { createWorker } = await import("tesseract.js");
          const worker = await createWorker("eng");
          const images = await renderPdfPages(buffer, Array.from({ length: 10 }, (_, i) => i));
          const texts: string[] = [];
          for (const [index, url] of Object.entries(images)) {
            const { data } = await worker.recognize(url);
            texts.push(`--- Page ${Number(index) + 1} ---\n${data.text}`);
          }
          await worker.terminate();
          downloadText(texts.join("\n\n"), `${name}-ocr.txt`);
          setMessage({ kind: "success", text: `OCR complete for ${texts.length} pages. Text downloaded.` });
          break;
        }
        case "pdf2word":
        case "pdf2txt":
        case "pdf2md": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const analyzed = await analyzePdf(buffer);
          const images = await renderPdfPages(buffer, analyzed.pages.map((p) => p.sourcePageIndex).filter((i): i is number => i !== null));
          const format = activeTool === "pdf2word" ? "docx" : activeTool === "pdf2md" ? "md" : "txt";
          await exportDocument({ pages: analyzed.pages, images, title: name, format });
          setMessage({ kind: "success", text: "Conversion downloaded." });
          break;
        }
        case "pdf2csv": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const analyzed = await analyzePdf(buffer);
          const rows = ["page,block,text,fontSize,fontFamily"];
          analyzed.pages.forEach((page, pageIndex) => {
            page.blocks.forEach((block, blockIndex) => {
              const cell = `"${block.text.replace(/"/g, '""').replace(/\n/g, " ")}"`;
              rows.push(`${pageIndex + 1},${blockIndex + 1},${cell},${block.fontSize},${block.fontFamily}`);
            });
          });
          downloadText(rows.join("\n"), `${name}.csv`, "text/csv;charset=utf-8");
          setMessage({ kind: "success", text: "CSV downloaded." });
          break;
        }
        case "pdf2ppt": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const analyzed = await analyzePdf(buffer);
          const { default: PptxGenJS } = await import("pptxgenjs");
          const pptx = new PptxGenJS();
          for (const page of analyzed.pages) {
            const slide = pptx.addSlide();
            const text = page.blocks.map((b) => b.text).join("\n\n").slice(0, 4000) || "Blank page";
            slide.addText(text, { x: 0.5, y: 0.5, w: 9, h: 4.5, fontSize: 14 });
          }
          await pptx.writeFile({ fileName: `${name}.pptx` });
          setMessage({ kind: "success", text: "PowerPoint downloaded." });
          break;
        }
        case "pdf2jpg":
        case "pdf2png": {
          if (!buffer) throw new Error("Choose a PDF first.");
          const { PDFDocument } = await import("pdf-lib");
          const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
          const images = await renderPdfPages(buffer, src.getPageIndices());
          const { default: JSZip } = await import("jszip");
          const zip = new JSZip();
          for (const [index, url] of Object.entries(images)) {
            if (activeTool === "pdf2jpg") {
              zip.file(`page-${Number(index) + 1}.jpg`, url.split(",")[1], { base64: true });
            } else {
              const img = new Image();
              img.src = url;
              await img.decode();
              const canvas = document.createElement("canvas");
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;
              canvas.getContext("2d")?.drawImage(img, 0, 0);
              const png = canvas.toDataURL("image/png").split(",")[1];
              zip.file(`page-${Number(index) + 1}.png`, png, { base64: true });
            }
          }
          const blob = await zip.generateAsync({ type: "uint8array" });
          downloadBytes(blob, `${name}-${activeTool === "pdf2jpg" ? "jpg" : "png"}.zip`, "application/zip");
          setMessage({ kind: "success", text: "Images downloaded as a ZIP." });
          break;
        }
        case "word2pdf": {
          if (!buffer) throw new Error("Choose a Word file first.");
          const mammoth = await import("mammoth");
          const { value } = await mammoth.extractRawText({ arrayBuffer: buffer });
          const { jsPDF } = await import("jspdf");
          const doc = new jsPDF({ unit: "pt", format: "letter" });
          doc.setFont("helvetica", "normal");
          doc.setFontSize(11);
          const lines = doc.splitTextToSize(value || "(empty document)", 500) as string[];
          let y = 56;
          for (const line of lines) {
            if (y > 740) { doc.addPage(); y = 56; }
            doc.text(line, 56, y);
            y += 15;
          }
          downloadBytes(doc.output("arraybuffer") as unknown as Uint8Array, `${name}.pdf`);
          setMessage({ kind: "success", text: "Word converted to PDF." });
          break;
        }
        case "ppt2pdf": {
          if (!buffer) throw new Error("Choose a PowerPoint file first.");
          const { default: JSZip } = await import("jszip");
          const zip = await JSZip.loadAsync(buffer);
          const slideFiles = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort();
          const texts: string[] = [];
          for (const file of slideFiles) {
            const xml = await zip.file(file)?.async("string");
            const matches = [...(xml?.matchAll(/<a:t>([^<]+)<\/a:t>/g) ?? [])].map((m) => m[1]);
            texts.push(matches.join(" "));
          }
          const { jsPDF } = await import("jspdf");
          const doc = new jsPDF({ unit: "pt", format: "letter" });
          doc.setFont("helvetica", "normal");
          doc.setFontSize(11);
          texts.forEach((text, index) => {
            if (index > 0) doc.addPage();
            const lines = doc.splitTextToSize(text || "(empty slide)", 500) as string[];
            let y = 56;
            for (const line of lines) {
              if (y > 740) { doc.addPage(); y = 56; }
              doc.text(line, 56, y);
              y += 15;
            }
          });
          downloadBytes(doc.output("arraybuffer") as unknown as Uint8Array, `${name}.pdf`);
          setMessage({ kind: "success", text: `Converted ${texts.length} slides to PDF.` });
          break;
        }
        case "excel2pdf": {
          if (!buffer) throw new Error("Choose an Excel file first.");
          const XLSX = await import("xlsx");
          const workbook = XLSX.read(buffer, { type: "array" });
          const { jsPDF } = await import("jspdf");
          const doc = new jsPDF({ unit: "pt", format: "letter" });
          doc.setFont("helvetica", "normal");
          doc.setFontSize(9);
          workbook.SheetNames.forEach((sheetName, sheetIndex) => {
            if (sheetIndex > 0) doc.addPage();
            const sheet = workbook.Sheets[sheetName];
            const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
            let y = 56;
            doc.text(sheetName, 56, y);
            y += 20;
            for (const row of rows.slice(0, 60)) {
              const line = (row as unknown[]).map((c) => String(c)).join("  |  ").slice(0, 110);
              if (y > 740) { doc.addPage(); y = 56; }
              doc.text(line, 56, y);
              y += 13;
            }
          });
          downloadBytes(doc.output("arraybuffer") as unknown as Uint8Array, `${name}.pdf`);
          setMessage({ kind: "success", text: "Excel converted to PDF." });
          break;
        }
        case "jpg2pdf":
        case "png2pdf": {
          if (files.length === 0) throw new Error("Choose images first.");
          const { jsPDF } = await import("jspdf");
          let doc: InstanceType<typeof jsPDF> | null = null;
          for (const file of files) {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.src = url;
            await img.decode();
            const orientation = img.naturalWidth > img.naturalHeight ? "landscape" : "portrait";
            if (!doc) doc = new jsPDF({ orientation, unit: "pt", format: [img.naturalWidth, img.naturalHeight] });
            else doc.addPage([img.naturalWidth, img.naturalHeight], orientation);
            doc.addImage(url, file.type === "image/png" ? "PNG" : "JPEG", 0, 0, img.naturalWidth, img.naturalHeight);
            URL.revokeObjectURL(url);
          }
          if (doc) downloadBytes(doc.output("arraybuffer") as unknown as Uint8Array, `${fileStem(files[0].name)}.pdf`);
          setMessage({ kind: "success", text: "Images converted to PDF." });
          break;
        }
        case "share": {
          if (!buffer || !first) throw new Error("Choose a PDF first.");
          const analyzed = await analyzePdf(buffer);
          const base64 = Buffer.from(new Uint8Array(buffer)).toString("base64");
          const created = await apiJson<{ project: { id: string } }>("/api/projects", {
            method: "POST",
            body: JSON.stringify({ title: name, fileName: first.name, fileSize: buffer.byteLength, mimeType: "application/pdf", fileBase64: base64, pages: analyzed.pages }),
          });
          const link = `${window.location.origin}/workspace`;
          await navigator.clipboard.writeText(link);
          setMessage({ kind: "success", text: `Saved to your workspace (${created.project.id.slice(0, 8)}…). Link copied: ${link}` });
          break;
        }
        default:
          throw new Error("That tool isn’t wired up yet.");
      }
    } catch (error) {
      setMessage({ kind: "error", text: getErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const needsSecondFile = activeTool === "addimage";
  const multiFile = ["merge", "jpg2pdf", "png2pdf"].includes(activeTool);

  return (
    <div className="min-h-screen bg-paper">
      <header className="sticky top-0 z-40 border-b border-ink/10 bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8">
          <Brand />
          <nav className="hidden items-center gap-6 text-sm text-soft md:flex" aria-label="Main">
            <Link href="/" className="hover:text-ink">Home</Link>
            <Link href="/workspace" className="hover:text-ink">Workspace</Link>
            <Link href="/tools" className="font-medium text-ink">Tools</Link>
          </nav>
          <Link href="/workspace" className="inline-flex h-10 items-center rounded-full bg-ink px-4 text-sm font-medium text-paper hover:bg-flame">Open workspace</Link>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-12 sm:px-8">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-soft">Unfold tools</p>
        <h1 className="mt-4 max-w-3xl font-serif text-[clamp(2.4rem,5vw,4rem)] leading-[0.98] tracking-[-0.035em] text-ink">
          Every PDF job, one quiet place.
        </h1>
        <p className="mt-4 max-w-2xl text-[16px] leading-[1.7] text-soft">
          Merge, split, convert, sign, protect, and more — without uploading your files to a dozen different sites.
        </p>

        <div className="mt-10 space-y-8">
          {categories.map((category) => (
            <section key={category}>
              <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-soft">{category}</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {TOOLS.filter((t) => t.category === category).map((tool) => (
                  <ToolButton key={tool.id} active={activeTool === tool.id} onClick={() => resetTool(tool.id)}>
                    <span className="flex items-center gap-2 font-serif text-[17px] text-ink">
                      <FileText className="h-4 w-4 text-flame" aria-hidden="true" />
                      {tool.title}
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-soft">{tool.blurb}</span>
                  </ToolButton>
                ))}
              </div>
            </section>
          ))}
        </div>

        <section className="card-shadow mt-10 rounded-[28px] border border-ink/10 bg-paper-3 p-5 sm:p-7" aria-label={`${activeDef.title} panel`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-flame">{activeDef.category}</p>
              <h2 className="mt-2 font-serif text-[2rem] leading-none tracking-[-0.025em] text-ink">{activeDef.title}</h2>
              <p className="mt-2 text-sm leading-6 text-soft">{activeDef.blurb}</p>
            </div>
            <span className="rounded-full border border-ink/10 bg-paper px-3 py-1 text-xs text-soft">{files.length} file{files.length === 1 ? "" : "s"} selected</span>
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <label className="block rounded-2xl border-2 border-dashed border-ink/20 bg-paper/60 p-5 text-center">
              <Upload className="mx-auto h-5 w-5 text-flame" aria-hidden="true" />
              <span className="mt-2 block text-sm font-medium text-ink">{multiFile ? "Choose files" : "Choose file"}</span>
              <span className="mt-1 block text-xs text-soft">{files.length > 0 ? files.map((f) => f.name).join(", ") : "PDF, DOCX, PPTX, XLSX, JPG, or PNG depending on the tool"}</span>
              <input
                type="file"
                multiple={multiFile}
                accept={activeTool === "word2pdf" ? ".docx" : activeTool === "ppt2pdf" ? ".pptx" : activeTool === "excel2pdf" ? ".xlsx,.xls" : activeTool === "jpg2pdf" ? ".jpg,.jpeg" : activeTool === "png2pdf" ? ".png" : ".pdf"}
                className="mt-3 block w-full text-xs text-soft"
                onChange={(event) => pickFiles(event.target.files, setFiles)}
              />
            </label>

            {needsSecondFile ? (
              <label className="block rounded-2xl border-2 border-dashed border-ink/20 bg-paper/60 p-5 text-center">
                <Upload className="mx-auto h-5 w-5 text-flame" aria-hidden="true" />
                <span className="mt-2 block text-sm font-medium text-ink">Choose image</span>
                <span className="mt-1 block text-xs text-soft">{secondFiles.length > 0 ? secondFiles[0].name : "JPG or PNG"}</span>
                <input type="file" accept="image/png,image/jpeg" className="mt-3 block w-full text-xs text-soft" onChange={(event) => pickFiles(event.target.files, setSecondFiles)} />
              </label>
            ) : (
              <div className="rounded-2xl border border-ink/10 bg-paper/60 p-5">
                <p className="text-sm font-medium text-ink">Options</p>
                {activeTool === "extract" || activeTool === "remove" || activeTool === "rearrange" ? (
                  <input value={option} onChange={(e) => setOption(e.target.value)} placeholder="Pages, e.g. 1, 3-5" className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm outline-none focus:border-flame/50" />
                ) : activeTool === "rotate" ? (
                  <select value={option} onChange={(e) => setOption(e.target.value)} className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm">
                    <option value="90">90° clockwise</option>
                    <option value="180">180°</option>
                    <option value="270">270° clockwise</option>
                  </select>
                ) : activeTool === "resize" ? (
                  <select value={option} onChange={(e) => setOption(e.target.value)} className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm">
                    <option value="a4">A4</option>
                    <option value="letter">Letter</option>
                    <option value="a5">A5</option>
                  </select>
                ) : activeTool === "watermark" || activeTool === "annotate" ? (
                  <input value={option} onChange={(e) => setOption(e.target.value)} placeholder={activeTool === "watermark" ? "Watermark text" : "Annotation text"} className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm outline-none focus:border-flame/50" />
                ) : activeTool === "table" ? (
                  <textarea value={option} onChange={(e) => setOption(e.target.value)} rows={4} placeholder={"Name,Value\nAlpha,1"} className="mt-3 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 py-2 text-sm outline-none focus:border-flame/50" />
                ) : activeTool === "pagenumbers" ? (
                  <select value={option} onChange={(e) => setOption(e.target.value)} className="mt-3 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm">
                    <option value="bottom-center">Bottom center</option>
                    <option value="bottom-right">Bottom right</option>
                    <option value="bottom-left">Bottom left</option>
                  </select>
                ) : (
                  <p className="mt-3 text-xs leading-5 text-soft">No extra options needed for this tool.</p>
                )}
              </div>
            )}
          </div>

          {activeTool === "esign" ? (
            <div className="mt-4 rounded-2xl border border-ink/10 bg-paper/60 p-4">
              <p className="text-sm font-medium text-ink">Draw your signature</p>
              <canvas
                ref={signatureRef}
                width={640}
                height={180}
                className="mt-3 h-36 w-full cursor-crosshair rounded-xl border border-ink/10 bg-white"
                onMouseDown={() => { drawingRef.current = true; }}
                onMouseUp={() => { drawingRef.current = false; }}
                onMouseLeave={() => { drawingRef.current = false; }}
                onMouseMove={(event) => {
                  if (!drawingRef.current || !signatureRef.current) return;
                  const rect = signatureRef.current.getBoundingClientRect();
                  const x = ((event.clientX - rect.left) / rect.width) * signatureRef.current.width;
                  const y = ((event.clientY - rect.top) / rect.height) * signatureRef.current.height;
                  const ctx = signatureRef.current.getContext("2d");
                  if (!ctx) return;
                  ctx.fillStyle = "#16211c";
                  ctx.beginPath();
                  ctx.arc(x, y, 2, 0, Math.PI * 2);
                  ctx.fill();
                }}
              />
              <button type="button" onClick={() => signatureRef.current?.getContext("2d")?.clearRect(0, 0, 640, 180)} className="mt-2 text-xs font-medium text-soft hover:text-ink">Clear signature</button>
            </div>
          ) : null}

          {activeTool === "fillform" && formFields.length > 0 ? (
            <div className="mt-4 grid gap-3 rounded-2xl border border-ink/10 bg-paper/60 p-4 sm:grid-cols-2">
              {formFields.map((field) => (
                <label key={field.name} className="block">
                  <span className="text-xs font-medium text-ink">{field.name} <span className="text-soft">({field.type})</span></span>
                  <input value={formValues[field.name] ?? ""} onChange={(e) => setFormValues((v) => ({ ...v, [field.name]: e.target.value }))} className="mt-1 h-10 w-full rounded-xl border border-ink/10 bg-paper-3 px-3 text-sm outline-none focus:border-flame/50" />
                </label>
              ))}
            </div>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void run()} disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-paper hover:bg-flame disabled:opacity-50">
              {busy ? <span className="spinner" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
              {busy ? "Working…" : "Run tool"}
            </button>
            {message ? (
              <p role={message.kind === "error" ? "alert" : "status"} className={cn("flex items-start gap-2 rounded-xl border px-3 py-2 text-sm leading-6", message.kind === "error" ? "border-flame/30 bg-flame/[0.06] text-ink" : "border-ink/10 bg-paper text-ink")}>
                {message.kind === "error" ? <AlertTriangle className="mt-1 h-4 w-4 text-flame" aria-hidden="true" /> : <Check className="mt-1 h-4 w-4 text-moss" aria-hidden="true" />}
                {message.text}
              </p>
            ) : null}
          </div>
        </section>

        <p className="mt-8 max-w-3xl text-xs leading-5 text-soft">
          Tools run in your browser where possible. OCR, watermark removal, and protection are intentionally simple: OCR recognizes text, watermark removal covers common areas, and protection flattens pages so text can’t be selected. For precise editing, use the workspace editor.
        </p>
      </main>
    </div>
  );
}
