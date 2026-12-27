"use client";

/**
 * Save an edited page as a picture: the original at full size, changed words
 * replaced, and everything else left as it was.
 */
import type { DocumentFont } from "@/lib/fonts/document";
import { barsOf, displaySizeOf, fittedSizes, growthsOf, layoutRetyped, movedBlock, piecesOf, placeLines, retypedBlocks, type Kept, type Layout, type Rect, type Setting } from "@/lib/fonts/layout";
import { resolveFont } from "@/lib/fonts/resolve";
import type { ExportInput } from "@/lib/pdf/export";
import type { PageState, TextBlock } from "@/lib/types";
import { canvasFrom, erasePrinted, jpegQuality, loadImage, paintCovers } from "./cleanup";
import { canvasFont, composePicture, displayPage, loadFonts, printedMeasure, type Composed } from "./compose";
import { decodePicture, drawBitmap } from "./import";
import { printedBlock, roomForWide, shiftAt, shiftOf, shiftedLayout, type Shift } from "./reflow";
import { renderScanPage } from "@/lib/pdf/import";

/** A changed or added block, wrapped and placed with its font. */
export async function setText(context: CanvasRenderingContext2D, block: TextBlock, page: PageState, input: { fonts?: DocumentFont[] }, asPrinted?: TextBlock["lines"], styled?: Omit<Setting, "measured">) {
  const value = block.text.trim();
  const resolved = resolveFont(block, value || block.originalText, input.fonts ?? []);
  await loadFonts(resolved, value || block.originalText);

  // Work in page points; the canvas is scaled to the picture.
  const size = block.fontSize;
  const font = canvasFont(resolved, 100);
  const measureIn = (face: string, at: number) => (text: string) => {
    context.font = face;
    return (context.measureText(text).width * at) / 100 + (block.letterSpacing ?? 0) * at * [...text].length;
  };
  // Set as printed, words keep the size and the face they were printed in.
  const ownSize = asPrinted || styled ? (block.original?.fontSize ?? size) : size;
  const ownFont = asPrinted || styled ? canvasFont(resolveFont({ ...block, fontFamily: block.original?.fontFamily ?? block.fontFamily, fontName: block.original?.fontName ?? block.fontName, bold: block.original?.bold ?? block.bold, italic: block.original?.italic ?? block.italic }, value, input.fonts ?? []), 100) : font;
  const measure = measureIn(ownFont, ownSize);
  const metrics = metricsOf(context, ownFont);
  // Added text just wraps. The PDF's own is placed with its neighbours, by `layoutRetyped`. A line of it set lower down stays as it was printed.
  const lines = !asPrinted && value && (block.isNew || block.ocr) ? placeLines(block, page, value, measure, metrics) : [];
  const layout: Layout = { lines, kept: [], covers: [] };
  /** The text's measures, and the same set bold or italic, or at another size. */
  const setting = (): Setting => ({
    text: value,
    measure,
    metrics,
    ...(styled ? { styled: styled.styled } : {}),
    styled: (text, look) =>
      measureIn(canvasFont(resolveFont({ ...block, bold: look.bold ?? block.bold, italic: look.italic ?? block.italic }, text, input.fonts ?? []), 100), ownSize)(text),
    measured: async (at) => {
      const face = ownFont;
      return { text: value, measure: measureIn(face, at), metrics: metricsOf(context, face) };
    },
  });
  if (asPrinted) {
    // A line as it was printed: each printed line set where it now is, in the words and size it was printed in.
    const printedLines = asPrinted.map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width }));
    layout.lines = printedLines;
    return { font: ownFont, size: ownSize, text: value, measure, metrics, layout, setting };
  }
  return { font, size, text: value, measure, metrics, layout, setting };
}

/** Where the printed lines of a block were, as a cover for `erasePrinted`. */
function coverLines(block: TextBlock, lines: NonNullable<TextBlock["lines"]>, at: Shift[]): Array<Layout["covers"][number] & { color: string }> {
  const own = block.original?.fontSize ?? block.fontSize;
  const first = lines[0];
  if (!first) return [];
  const x0 = Math.min(...lines.map((line) => line.x)) - own * 0.2;
  const x1 = Math.max(...lines.map((line) => line.x + line.width)) + own * 0.2;
  const top = first.baseline - own * 0.95;
  const bottom = lines[lines.length - 1].baseline + own * 0.3;
  const middle = first.x + first.width / 2;
  const was = shiftAt(at, middle, first.baseline) + shiftAt(at, middle, first.baseline - own * 0.5);
  return [{ x: x0, y: top + was, width: x1 - x0, height: bottom - top, color: block.background }];
}

export function metricsOf(context: CanvasRenderingContext2D, font: string) {
  context.font = font;
  context.fontKerning = "normal";
  const probe = context.measureText("Hg");
  return {
    ascent: (probe.fontBoundingBoxAscent ?? 90) / 100,
    descent: (probe.fontBoundingBoxDescent ?? 23) / 100,
  };
}

export function drawText(
  context: CanvasRenderingContext2D,
  block: TextBlock,
  set: Awaited<ReturnType<typeof setText>>,
  fonts: DocumentFont[] = [],
): void {
  context.textBaseline = "alphabetic";
  context.fontKerning = "normal";
  const fill = (bar: ReturnType<typeof barsOf>[number]) => {
    context.fillStyle = bar.color;
    context.fillRect(bar.x, bar.y, bar.width, bar.height);
  };
  for (const line of set.layout.lines) {
    // A line set afresh is drawn in the size it was set at, where that says otherwise than the block does.
    const size = line.size ?? set.layout.size ?? set.size;
    barsOf(line, size, "under").forEach(fill);
    context.fillStyle = line.mark?.color ?? block.color;
    for (const piece of piecesOf(line, set.measure)) {
      context.save();
      context.font =
        line.mark && (line.mark.bold !== undefined || line.mark.italic !== undefined)
          ? canvasFont(
              resolveFont(
                { ...block, bold: line.mark.bold ?? block.bold, italic: line.mark.italic ?? block.italic },
                piece.text,
                fonts,
              ),
              100,
            )
          : set.font;
      context.translate(piece.x, line.baseline);
      context.scale(size / 100, size / 100);
      if (!block.letterSpacing) {
        context.fillText(piece.text, 0, 0);
      } else {
        let cursor = 0;
        for (const char of piece.text) {
          context.fillText(char, cursor, 0);
          cursor += context.measureText(char).width + block.letterSpacing * 100;
        }
      }
      context.restore();
    }
    barsOf(line, size, "over").forEach(fill);
  }
}

export async function renderPicture(
  input: ExportInput,
  page: PageState,
  format: "jpg" | "png",
): Promise<{ blob: Blob; simplified: number }> {
  const picture = input.sourceType !== undefined && input.sourceType !== "application/pdf";
  let canvas: HTMLCanvasElement;
  if (page.sourcePageIndex !== null && picture && input.source) {
    const bitmap = await decodePicture(input.source, input.sourceType as string);
    canvas = drawBitmap(bitmap, 1);
    bitmap.close();
  } else if (page.sourcePageIndex !== null && input.source && !picture) {
    // A PDF's own page is drawn again finely, as its saved PDF has it.
    canvas = await renderScanPage(input.source, page.sourcePageIndex, 3600, 4);
  } else if (page.sourcePageIndex !== null) {
    const rendered = input.images[page.sourcePageIndex];
    if (!rendered) throw new Error("The page isn’t ready yet. Give it a second and try again.");
    canvas = canvasFrom(await loadImage(rendered));
  } else {
    canvas = document.createElement("canvas");
    canvas.width = Math.round(page.width * 2);
    canvas.height = Math.round(page.height * 2);
    const blank = canvas.getContext("2d")!;
    blank.fillStyle = page.background;
    blank.fillRect(0, 0, canvas.width, canvas.height);
  }

  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  // The picture as printed, before anything is painted over it: letters are cut from it and the print's font read on it.
  const pristine = document.createElement("canvas");
  pristine.width = canvas.width;
  pristine.height = canvas.height;
  const pristineContext = pristine.getContext("2d", { willReadFrequently: true })!;
  pristineContext.drawImage(canvas, 0, 0);
  // The PDF's own changed words are placed first, to know what to paint out.
  let printed = page;
  const typed = new Map<string, Awaited<ReturnType<typeof setText>>>();
  for (const block of retypedBlocks(page)) typed.set(block.id, await setText(context, block, page, input));
  const keptHere = new Map<string, Kept>();
  for (const [id, layout] of await layoutRetyped(page, (block) => typed.get(block.id)!.setting(), undefined, keptHere)) typed.get(id)!.layout = layout;
  // Text set smaller to stay in its place is set in that size.
  let fitted = fittedSizes(page, new Map([...typed].map(([id, set]) => [id, set.layout])));
  for (const [id, size] of fitted) {
    const block = page.blocks.find((each) => each.id === id);
    if (block && !typed.get(id)?.layout.reset && !(block.ocr && typed.get(id)?.layout.size !== undefined)) typed.set(id, await setText(context, { ...block, fittedSize: size }, page, input));
  }
  let composed = new Map<string, Composed>();
  let shifts: Shift[] = [];
  /** What was painted out of the picture before anything was set on it. */
  let bare: Array<Rect & { color: string }> = [];
  // Picture blocks whose words are set where they were printed, and the printed lines they keep as they stand.
  let keptAs = keptHere;
  const took = (by: Map<string, Awaited<ReturnType<typeof setText>>>) =>
    [...by.values()].flatMap((set) => [...(set.layout.took ?? []), ...(set.layout.over ?? [])].map((area) => ({ ...area, color: page.background })));
  if (page.sourcePageIndex !== null) {
    const coversOf = (by: Map<string, Awaited<ReturnType<typeof setText>>>) =>
      page.blocks.flatMap((block) => (by.get(block.id)?.layout.covers ?? []).map((cover) => ({ ...cover, color: block.background })));
    const own = !page.blocks.some((block) => block.ocr);
    let room: { shifts: Shift[]; covers: Array<Layout["covers"][number] & { color: string }> } = { shifts: [], covers: [] };
    // The words moved: where they were printed, and where the page stood when they were moved.
    const made: Array<{ block: TextBlock; lines: NonNullable<TextBlock["lines"]>; at: Shift[] }> = [];
    for (let pass = 0; own && pass < 3; pass += 1) {
      const wide = page.blocks.flatMap((block) => {
        const layout = typed.get(block.id)?.layout;
        return layout?.wide ? [{ block, layout }] : [];
      });
      const found = roomForWide(page, wide);
      if (!found.shifts.length && !found.covers.length) break;
      const before = room.shifts;
      room = { shifts: [...room.shifts, ...found.shifts], covers: [...room.covers, ...found.covers] };
      const moved = page.blocks.flatMap((block) => {
        const layout = typed.get(block.id)?.layout;
        if (!layout?.moved?.length) return [];
        if (!made.some((each) => each.block === block)) made.push({ block, lines: layout.moved, at: layout.wideAt ?? before });
        return [movedBlock(block, layout)];
      });
      typed.clear();
      for (const block of retypedBlocks(page)) typed.set(block.id, await setText(context, block, page, input));
      // Words moved from where they were printed are measured as they were.
      const again = new Map<string, Awaited<ReturnType<typeof setText>>>();
      for (const block of moved) again.set(block.id, await setText(context, block, page, input));
      for (const [id, layout] of await layoutRetyped(page, (block) => again.get(block.id)?.setting() ?? typed.get(block.id)!.setting(), room.shifts)) typed.get(id)!.layout = layout;
      fitted = fittedSizes(page, new Map([...typed].map(([id, set]) => [id, set.layout])));
    }
    // What was printed where new words now go is painted out before anything is set, as in the editor.
    // A page of the PDF's own text paints over what its moved words ran over once it has drawn the rest of it.
    if (room.covers.length && own) {
      paintCovers(context, page, coversOf(typed));
      if (room.shifts.length) {
        for (const cover of room.covers) paintCovers(context, page, [cover]);
        for (const each of made) erasePrinted(context, coverLines(each.block, each.lines, each.at));
      } else erasePrinted(context, room.covers);
    }
    if (!own) {
      // Printed lines that new words were set over, and the place words moved down were printed in, are bare.
      bare = took(typed);
      paintCovers(context, page, coversOf(typed));
      if (bare.length) erasePrinted(context, bare);
    } else if (!room.covers.length) {
      // A page of the PDF's own text with nothing moved for room: its changed
      // lines are still painted out whole, or the old words show through
      // behind the new ones as traces.
      paintCovers(context, page, coversOf(typed));
    }
    const covers = [...coversOf(typed), ...room.covers];
    const grown = growthsOf(page, new Map([...typed].map(([id, set]) => [id, set.layout])), fitted);
    const result = await composePicture(context, page, input.fonts ?? [], {
      letters: pristineContext,
      covers: own ? [] : [],
      grown,
      made: own ? made : [],
      laid: own ? undefined : new Map([...typed].map(([id, set]) => [id, set.layout])),
      kept: own ? undefined : keptAs,
    });
    composed = result.composed;
    shifts = [...room.shifts, ...result.shifts];
    // What the picture's words were set at decides where everything else on the page goes.
    printed = displayPage(page, composed);
    // Words of the PDF's own text moved down by lines set past a column are set as printed there, and as moved in a picture.
    const wide = own ? room.shifts : result.shifts;
    if (wide.length) {
      const movedDown = (line: { x: number; width: number; baseline: number }) => shiftAt(wide, line.x + line.width / 2, line.baseline);
      if (own) {
        for (const block of page.blocks) {
          const set = typed.get(block.id);
          if (block.isNew || block.ocr || block.edited || !set) continue;
          const lines = block.lines ?? [];
          if (!lines.some((line) => movedDown(line) !== 0)) continue;
          const was = printedBlock(block);
          const kept = shiftedLayout(wide, was, { lines: [], kept: lines, covers: [] }).kept;
          typed.set(block.id, await setText(context, block, printed, input, kept));
        }
      } else {
        // Words of a picture's own text moved down: laid out again where the page now stands, as the editor lays them out.
        const again = new Map<string, Awaited<ReturnType<typeof setText>>>();
        for (const block of printed.blocks) if (typed.has(block.id)) again.set(block.id, await setText(context, block, printed, input));
        keptAs = new Map();
        for (const [id, layout] of await layoutRetyped(printed, (block) => again.get(block.id)!.setting(), shifts, keptAs)) again.get(id)!.layout = layout;
        // What was painted out stays as it was painted.
        for (const [id, set] of again) {
          const was = typed.get(id)?.layout;
          typed.set(id, { ...set, layout: { ...set.layout, took: was?.took ?? set.layout.took, over: was?.over ?? set.layout.over } });
        }
      }
    }
    // As in `drawPicture`: a shown size alone does not move anything, and the first layout already has it.
    if (printed !== page && shifts.length) {
      typed.clear();
      for (const block of retypedBlocks(printed)) typed.set(block.id, await setText(context, block, printed, input));
      keptAs = new Map();
      for (const [id, layout] of await layoutRetyped(printed, (block) => typed.get(block.id)!.setting(), shifts, keptAs)) typed.get(id)!.layout = layout;
      for (const [id, each] of keptAs) keptAs.set(id, { ...each, block: printed.blocks.find((block) => block.id === id) ?? each.block });
    }
    if (!own && printed !== page && shifts.length) {
      // The picture's words were set at another size: what they ran over is bare now, before anything is set there.
      bare = took(typed);
      paintCovers(context, page, coversOf(typed));
      if (bare.length) erasePrinted(context, bare);
    }
    for (const block of printed.blocks) {
      const set = typed.get(block.id);
      if (set && !set.layout.moved) set.layout = shiftedLayout(shifts, block, set.layout);
    }
  }
  context.scale(canvas.width / page.width, canvas.height / page.height);

  for (const block of printed.blocks) {
    // Text read from a picture, and text set in its lettering, is drawn already.
    // A page drawn again has what was painted over painted out already.
    if (
      composed.get(block.id)?.lettered ||
      (composed.has(block.id) && bare.length === 0) ||
      (!block.isNew && !block.edited && !typed.has(block.id))
    )
      continue;
    const set = typed.get(block.id);
    if (set?.layout.reset && block.ocr && !block.isNew) {
      // Words set afresh in their place: each line in the size it was set at, where the page was made bare of all that was printed there.
      drawText(context, block, set);
      continue;
    }
    if (set?.layout.stand !== undefined && block.lines?.length && block.original && !block.isNew) {
      // Words of a picture set where they were printed: in the face and size they were printed in, where the page has them.
      const stood = keptAs.get(block.id);
      const by = shiftOf(shifts, printedBlock(block));
      const own = { ...block, lines: block.lines.map((line) => ({ ...line, baseline: line.baseline + by })), ...block.original };
      context.font = canvasFont(resolveFont(own, block.originalText, input.fonts ?? []), 100);
      const ownSize = own.fontSize;
      const measure = (text: string) => (context.measureText(text).width * ownSize) / 100 + (own.letterSpacing ?? 0) * ownSize * [...text].length;
      const setting: Omit<Setting, "measured"> = { text: set.text, measure, metrics: metricsOf(context, context.font), ...(stood?.setting.styled ? { styled: stood.setting.styled } : {}) };
      drawText(context, own, await setText(context, own, printed, input, own.lines, setting));
      continue;
    }
    if (!set && shifts.length && !block.isNew && !block.ocr) {
      // A line of the PDF's own text, printed in the page as it was, now set lower down.
      const was = printedBlock(block);
      const lines = shiftedLayout(shifts, was, { lines: [], kept: block.lines ?? [], covers: [] }).kept;
      drawText(context, block, await setText(context, { ...block, lines }, printed, input, lines));
      continue;
    }
    const size = Math.min(block.fontSize, displaySizeOf(block), block.fittedSize ?? Infinity);
    // A line that was painted out in the page's own words stays as it was printed.
    if (block.ocr && !block.edited && !block.isNew && set?.layout.took?.length && block.lines?.length && set.layout.lines.length === 0) continue;
    drawText(context, block, set ?? (await setText(context, size === block.fontSize ? block : { ...block, fontSize: size }, printed, input)), input.fonts ?? []);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, format === "png" ? "image/png" : "image/jpeg", jpegQuality(canvas)),
  );
  if (!blob) throw new Error("This browser couldn’t save the picture.");
  // The browser fills in missing letters from device fonts, so nothing is lost.
  return { blob, simplified: 0 };
}
