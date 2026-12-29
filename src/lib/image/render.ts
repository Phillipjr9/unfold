"use client";

/**
 * A page drawn as a picture is saved: the original at full size, the words
 * that changed set in their place, and everything else left as it was. The
 * editor shows this drawing, and the JPEG and PNG exports save it. The PDF
 * export lays it under its selectable text.
 */
import type { DocumentFont } from "@/lib/fonts/document";
import {
  asOwnLines,
  barsOf,
  displaySizeOf,
  fittedSizes,
  growthsOf,
  layoutRetyped,
  movedBlock,
  retypedBlocks,
  setLinesOf,
  type Kept,
  type Layout,
  type SetLine,
  type Setting,
} from "@/lib/fonts/layout";
import { resolveFont, type ResolvedFont } from "@/lib/fonts/resolve";
import { renderScanPage } from "@/lib/pdf/import";
import type { PageState, TextBlock, TextLine } from "@/lib/types";
import { canvasFrom, erasePrinted, loadImage, paintCovers } from "./cleanup";
import { canvasFont, composePicture, displayPage, drawPlaced, loadFonts, type Composed, type Reset } from "./compose";
import { drawText, metricsOf, setText } from "./export";
import { decodePicture, drawBitmap } from "./import";
import { letteringFor } from "./lettering";
import { readBlockStyle } from "./stylefit";
import { movedOf, printedBlock, printedLinesOf, roomForWide, shiftAt, shiftOf, shiftedBlock, shiftedLayout, slopeOf, type Shift } from "./reflow";

export type PictureSource = {
  sourceType?: string;
  /** The imported file, at its full size. */
  source?: ArrayBuffer | null;
  /** The fonts read from an imported PDF. */
  fonts?: DocumentFont[];
  /** The page as the editor first showed it, where the file itself isn't at hand. */
  imageUrl?: string;
  /** The editor's small copy of a picture, where the file itself isn't at hand. */
  bitmap?: { data: ArrayBuffer; type: string };
};

export type PictureDrawing = {
  canvas: HTMLCanvasElement;
  /** What each changed block was drawn with. */
  composed: Map<string, Composed>;
  /** The page as it is drawn: a block shrunk to fit, or moved by words above it, is so here. */
  shown: PageState;
  shifts: Shift[];
};

type Setting2 = Awaited<ReturnType<typeof setText>>;
type Area = { x: number; y: number; width: number; height: number; color: string };
type Made = { block: TextBlock; lines: TextLine[]; at: Shift[] };
type Fonts = { fonts?: DocumentFont[] };
type Measured = { measure: (text: string) => number; text: string };

/** How a block was printed, over what it is now: what its printed words are set in. */
function printedAs(block: TextBlock): TextBlock {
  return block.original ? { ...block, ...block.original } : block;
}

/** A block whose words are set where they were printed: in the face and size it was printed in, where the page has them. */
async function asPrintedText(
  context: CanvasRenderingContext2D,
  block: TextBlock,
  page: PageState,
  lines: TextLine[],
  by: number,
  setting: Setting,
  input: Fonts,
) {
  const own: TextBlock = {
    ...block,
    lines: lines.map((line) => ({ ...line, baseline: line.baseline + by })),
    ...block.original,
    letterSpacing: block.original?.letterSpacing ?? 0,
  };
  context.font = canvasFont(resolveFont(own, block.originalText, input.fonts ?? []), 100);
  const ownSize = own.fontSize;
  const measure = (text: string) => (context.measureText(text).width * ownSize) / 100 + (own.letterSpacing ?? 0) * ownSize * [...text].length;
  // The block's own words are measured in the face it was printed in, in whatever colours they are set.
  const styled: Omit<Setting, "measured"> = {
    text: setting.text,
    measure,
    metrics: metricsOf(context, context.font),
    styled: setting.styled ?? ((text) => measure(text)),
  };
  return setText(context, own, page, input, own.lines, styled);
}

/** Lines set in a block's own face, where they are set. */
function drawLines(
  context: CanvasRenderingContext2D,
  block: TextBlock,
  resolved: ResolvedFont,
  size: number,
  lines: SetLine[],
  measure: (value: string) => number,
  ink = block.color,
) {
  context.textBaseline = "alphabetic";
  context.fontKerning = "normal";
  for (const line of lines) {
    const at = line.size ?? size;
    context.font = canvasFont(resolved, 100);
    const fill = (bar: ReturnType<typeof barsOf>[number]) => {
      context.fillStyle = bar.color;
      context.fillRect(bar.x, bar.y, bar.width, bar.height);
    };
    barsOf(line, at, "under").forEach(fill);
    context.fillStyle = ink;
    if (!block.angle) {
      context.save();
      context.translate(line.x, line.baseline);
      context.scale(at / 100, at / 100);
      context.font = canvasFont(resolved, 100);
      context.fillText(line.text, 0, 0);
      context.restore();
    } else {
      // A tilted line runs along the tilt; its letters stand upright on it.
      const slope = slopeOf(block);
      let x = line.x;
      for (const piece of [...line.text.matchAll(/\S+|\s+/g)].map((each) => each[0])) {
        const width = measure(piece);
        if (piece.trim()) {
          context.save();
          context.translate(x, line.baseline + slope * (x - line.x));
          context.rotate(((block.angle ?? 0) * Math.PI) / 180);
          context.scale(at / 100, at / 100);
          context.font = canvasFont(resolved, 100);
          context.fillText(piece, 0, 0);
          context.restore();
        }
        x += width;
      }
    }
    barsOf(line, at, "over").forEach(fill);
  }
}

/** What was printed of a block, painted out in its paper. `measure` is the face the block's words are set in now. */
async function eraseFromBare(context: CanvasRenderingContext2D, page: PageState, block: TextBlock, lines: TextLine[], input: Fonts, measured: Measured) {
  const own = block.original?.fontSize ?? block.fontSize;
  if (!lines.length) return;
  if (block.ocr && !block.isNew) {
    // A picture's words: set again in the block's own face, so they are painted over in it.
    const value = block.originalText;
    const resolved = resolveFont(printedAs(block), value, input.fonts ?? []);
    await loadFonts(resolved, value);
    drawLines(context, block, resolved, own, lines, () => 0, block.background);
    // What the letters' strokes reach above and below the lines' pens.
    if (!block.angle) {
      const x0 = Math.max(0, Math.min(...lines.map((line) => line.x)) - own * 0.3);
      const x1 = Math.min(page.width, Math.max(...lines.map((line) => line.x + line.width)) + own * 0.3);
      const y0 = Math.max(0, Math.min(...lines.map((line) => line.baseline)) - own * 0.25);
      const y1 = Math.min(page.height, Math.max(...lines.map((line) => line.baseline)) + own * 0.08);
      if (x1 > x0 && y1 > y0) {
        context.fillStyle = block.background;
        context.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
    return;
  }
  // The PDF's own words: set again as they were printed, in the block's paper.
  const printed = printedAs(block);
  drawText(context, { ...printed, color: block.background }, await setText(context, { ...block, lines }, page, input, lines, { ...measured, metrics: { ascent: 0.9, descent: 0.23 } }));
}

async function sourceCanvas(page: PageState, from: PictureSource): Promise<HTMLCanvasElement> {
  const picture = from.sourceType !== undefined && from.sourceType !== "application/pdf";
  if (picture && from.source) {
    const bitmap = await decodePicture(from.source, from.sourceType as string);
    const canvas = drawBitmap(bitmap, 1);
    bitmap.close();
    return canvas;
  }
  if (page.sourcePageIndex !== null && from.source) {
    // A PDF's own page is drawn again finely, as its saved PDF has it.
    return await renderScanPage(from.source, page.sourcePageIndex, 3600, 4);
  }
  if (from.imageUrl) return canvasFrom(await loadImage(from.imageUrl));
  if (from.bitmap) {
    // The editor keeps a small copy of a picture; it is drawn at that size.
    const bitmap = await decodePicture(from.bitmap.data, from.bitmap.type);
    const canvas = drawBitmap(bitmap, 1);
    bitmap.close();
    return canvas;
  }
  throw new Error("The page isn’t ready yet. Give it a second and try again.");
}

/**
 * Draw `page` as a picture, as `renderPicture` saves it: every word printed on
 * it taken out where it changed, room made for longer text, and the new words
 * set in their place. The canvas always starts as the whole rendered page, so
 * everything that didn't change stays. With `only` (a page of a PDF's own
 * text), only the changed blocks are painted out and set again, measured
 * against the page as printed.
 */
export async function drawPicture(
  page: PageState,
  from: PictureSource,
  { only = false }: { only?: boolean } = {},
): Promise<PictureDrawing> {
  const input: Fonts = { fonts: from.fonts ?? [] };
  const original = page.sourcePageIndex !== null && !page.blocks.some((block) => block.ocr);
  const whole = await sourceCanvas(page, from);
  const canvas = whole;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  // The picture as printed, before anything is painted over it: letters are cut from it and the print's font read on it.
  const pristine = document.createElement("canvas");
  pristine.width = whole.width;
  pristine.height = whole.height;
  const pristineContext = pristine.getContext("2d", { willReadFrequently: true })!;
  pristineContext.drawImage(whole, 0, 0);
  /** The page as printed on this canvas: what is taken out of it is taken out from here. */
  const was = page;
  const source = (printed: PageState): PageState => (only ? was : printed);
  const setOn = (block: TextBlock, printed: PageState, asPrinted?: TextBlock["lines"], styled?: Omit<Setting, "measured">) =>
    setText(context, block, source(printed), input, asPrinted, styled);
  /** Every changed block laid out. A block whose new words could not stand on its printed lines is set afresh there instead, by `layoutRetyped`, in the size it is drawn in. */
  const layOut = async (state: PageState, moved: Shift[] | undefined, kept: Map<string, Kept>): Promise<string[]> => {
    for (const block of retypedBlocks(state)) {
      const asPrinted =
        block.ocr && !block.isNew && block.lines?.length && !block.reset && block.fontSize === (block.original?.fontSize ?? block.fontSize) ? block.lines : undefined;
      typed.set(block.id, await setOn(block, state, asPrinted));
    }
    kept.clear();
    for (const [id, layout] of await layoutRetyped(state, (block) => typed.get(block.id)!.setting(), moved, kept)) typed.get(id)!.layout = layout;
    return [...typed.entries()].filter(([, set]) => set.layout.reset).map(([id]) => id);
  };
  /** Where something is painted out of the page as it was printed: the drawing canvas itself. */
  const printedOn = context;

  // Changed words are placed first: it decides what has to be painted out.
  let printed = page;
  const typed = new Map<string, Setting2>();
  for (const block of retypedBlocks(page)) typed.set(block.id, await setOn(block, page));
  const keptHere = new Map<string, Kept>();
  let afresh = await layOut(page, undefined, keptHere);
  // Text set smaller to stay in its place is set in that size.
  let fitted = fittedSizes(page, new Map([...typed].map(([id, set]) => [id, set.layout])));
  for (const [id, size] of fitted) {
    if (afresh.includes(id)) continue;
    const block = page.blocks.find((each) => each.id === id);
    // Already laid out in the size it is set at: measuring it again at its block's size would undo that.
    if (block && !(block.ocr && typed.get(id)?.layout.size !== undefined)) typed.set(id, await setOn({ ...block, fittedSize: size }, page));
  }
  let composed = new Map<string, Composed>();
  let shifts: Shift[] = [];
  /** What was painted out of the picture before anything was set on it. */
  let bare: Area[] = [];
  // Picture blocks whose words are set where they were printed, and the printed lines they keep as they stand.
  let keptAs = keptHere;
  const took = (): Area[] =>
    [...typed.values()].flatMap((set) =>
      [...(set.layout.took ?? []), ...(set.layout.over ?? [])].map((area) => ({ ...area, color: page.background })),
    );

  if (page.sourcePageIndex !== null) {
    const coversOf = () =>
      page.blocks.flatMap((block) => (typed.get(block.id)?.layout.covers ?? []).map((cover) => ({ ...cover, color: block.background })));
    // The page's own text: new lines set past a column move what is printed below them.
    let room: { shifts: Shift[]; covers: Array<Layout["covers"][number] & { color: string }> } = { shifts: [], covers: [] };
    // The words moved: where they were printed, and where the page stood when they were moved.
    const made: Made[] = [];
    for (let pass = 0; original && pass < 3; pass += 1) {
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
      for (const block of retypedBlocks(page)) typed.set(block.id, await setOn(block, page));
      // Words moved from where they were printed are measured as they were.
      const again = new Map<string, Setting2>();
      for (const block of moved) again.set(block.id, await setOn(block, page));
      for (const [id, layout] of await layoutRetyped(page, (block) => again.get(block.id)?.setting() ?? typed.get(block.id)!.setting(), room.shifts)) {
        typed.get(id)!.layout = layout;
      }
      fitted = fittedSizes(page, new Map([...typed].map(([id, set]) => [id, set.layout])));
    }
    // What was printed where new words now go is painted out before anything is set, as in the editor.
    // A page of the PDF's own text paints over what its moved words ran over once it has drawn the rest of it.
    // The changed lines' covers are painted out whole: painting only over the
    // old glyphs' shapes leaves their halos behind whenever the face or
    // position they are painted in is a fraction off the print's.
    // Every printed line of a changed block that is not kept, as a whole-line
    // cover at its printed place, whatever path laid the block out: a deleted
    // or reworded line must not survive as halos around its old glyphs, on
    // any path — with room made below another block as without.
    const goneCoversOf = () =>
      page.blocks.flatMap((block) => {
        if (block.isNew || !typed.has(block.id) || !printedLinesOf(block).length) return [];
        // Painted out where the words were printed, not where a dragged
        // block now stands: its lines were carried with it, its print wasn't.
        const kept = movedOf(block) ? [] : (typed.get(block.id)?.layout.kept ?? []);
        return printedLinesOf(block)
          .filter(
            (line) =>
              !kept.some(
                (each) => each === line || (each.baseline === line.baseline && each.x === line.x && each.text === line.text),
              ),
          )
          .flatMap((line) => coverLinesOf(block, [line], []));
      });
    const paintOutCovers = () => {
      if (room.covers.length && original) {
        paintCovers(printedOn, source(page), coversOf());
        const gone = goneCoversOf();
        if (gone.length) paintCovers(printedOn, source(page), gone);
        if (room.shifts.length) {
          for (const cover of room.covers) paintCovers(printedOn, source(page), [cover]);
          for (const each of made) erasePrinted(printedOn, coverLinesOf(each.block, each.lines, each.at));
        } else erasePrinted(printedOn, room.covers);
      } else if (!original) {
        // Printed lines that new words were set over, and the place words moved down were printed in, are bare.
        bare = took();
        paintCovers(printedOn, source(page), coversOf());
        const gone = goneCoversOf();
        if (gone.length) paintCovers(printedOn, source(page), gone);
        if (bare.length) erasePrinted(printedOn, bare);
      } else if (only) {
        // A PDF's own page with nothing moved for room: `composePicture` is
        // given no covers below in this mode, so paint the changed lines here.
        paintCovers(printedOn, source(page), coversOf());
        const gone = goneCoversOf();
        if (gone.length) paintCovers(printedOn, source(page), gone);
      }
    };
    if (only) {
      // What changed is painted out in the block's own paper, and set again in its place.
      context.save();
      context.setTransform(canvas.width / page.width, 0, 0, canvas.height / page.height, 0, 0);
      for (const block of retypedBlocks(page)) {
        if (block.isNew || !printedLinesOf(block).length) continue;
        const set = typed.get(block.id);
        if (!set) continue;
        // Lines whose words never changed keep their printed pixels: painting
        // them out here in another face's glyphs, and never setting them
        // again, is what left their halos standing around the new words.
        // A dragged block is the exception: its printed pixels stay where
        // they were printed while the block stands elsewhere, so every
        // printed line is painted out there and set again at the new place.
        const kept = movedOf(block) ? [] : set.layout.kept;
        const lines = printedLinesOf(block).filter(
          (line) =>
            !kept.some(
              (each) => each === line || (each.baseline === line.baseline && each.x === line.x && each.text === line.text),
            ),
        );
        if (lines.length) await eraseFromBare(context, page, block, lines, input, set);
      }
      for (const block of page.blocks) if (block.isNew && block.background !== page.background) {
        context.fillStyle = block.background;
        context.fillRect(block.x - 1, block.y - 1, block.width + 2, block.height + 2);
      }
      context.restore();
      paintOutCovers();
    } else {
      paintOutCovers();
    }
    // With `only`, words set again in their own face are measured against the page as printed, so they are set where they were printed.
    const again = new Map<string, Setting2>();
    if (only) {
      for (const block of retypedBlocks(page)) {
        if (block.isNew || !block.ocr || block.asPrinted !== undefined || !typed.has(block.id) || !block.lines?.length) continue;
        const whole = asOwnLines(block);
        if (whole === block) continue;
        const set = await setOn(whole, page);
        again.set(block.id, { ...set, layout: typed.get(block.id)!.layout });
      }
    }
    const measured = new Map([...typed, ...again]);
    const grown = growthsOf(page, new Map([...measured].map(([id, set]) => [id, set.layout])), fitted);
    // Blocks whose new words are set afresh in their place, and how those words are measured. A line of the block
    // as printed is where the new words start, as far down as the page has moved it.
    const resets = new Map<string, Reset>();
    for (const id of afresh) {
      const block = printed.blocks.find((each) => each.id === id);
      if (!block) continue;
      const laid = typed.get(id);
      const line = laid?.layout.lines[0];
      const by = line && laid?.layout.reset === undefined ? line.baseline - (block.printed?.[0]?.baseline ?? line.baseline) : 0;
      resets.set(id, {
        setting: { measure: laid ? laid.measure : (await setText(context, block, source(printed), input)).measure },
        by: Math.abs(by) < 0.01 ? 0 : by,
        size: laid?.layout.size,
      });
    }
    // A picture block's weight and slant are its matcher's guess, as a
    // built-in PDF font's flags are the file's guess: measure the print on
    // the untouched page and set the composer down with the measured style,
    // so the settled words are drawn in the weight they were printed in —
    // the same correction the typeset path below makes for a PDF block.
    const composeSource = source(page);
    const measuredBlocks = await Promise.all(
      composeSource.blocks.map(async (block) => {
        if (!block.ocr || block.isNew || !block.edited) return block;
        const reading = await readBlockStyle(
          pristineContext,
          block,
          pristineContext.canvas.height / page.height,
          input.fonts ?? [],
        );
        if (reading.bold === undefined && reading.italic === undefined) return block;
        return {
          ...block,
          ...(reading.bold !== undefined ? { bold: reading.bold } : {}),
          ...(reading.italic !== undefined ? { italic: reading.italic } : {}),
          original: block.original
            ? {
                ...block.original,
                ...(reading.bold !== undefined ? { bold: reading.bold } : {}),
                ...(reading.italic !== undefined ? { italic: reading.italic } : {}),
              }
            : block.original,
        };
      }),
    );
    const composePage = measuredBlocks.some((block, index) => block !== composeSource.blocks[index])
      ? { ...composeSource, blocks: measuredBlocks }
      : composeSource;
    const result = await composePicture(context, composePage, input.fonts ?? [], {
      // The letters are set here, in the picture's own lettering or in the font matched to it, and nothing is left for the caller.
      typeset: true,
      letters: pristineContext,
      covers: only ? [] : coversOf(),
      grown,
      made: original ? made : [],
      laid: original ? undefined : new Map([...measured].map(([id, set]) => [id, set.layout])),
      kept: original ? undefined : keptAs,
      bare: original ? [] : took(),
      resets: original ? undefined : resets,
    });
    composed = result.composed;
    shifts = [...room.shifts, ...result.shifts];
    // What the picture's words were set at decides where everything else on the page goes.
    printed = displayPage(page, composed);
    // Words of the PDF's own text moved down by lines set past a column are set as printed there, and as moved in a picture.
    const wide = original ? room.shifts : result.shifts;
    if (wide.length) {
      const movedDown = (line: { x: number; width: number; baseline: number }) => shiftAt(wide, line.x + line.width / 2, line.baseline);
      if (original) {
        for (const block of page.blocks) {
          const set = typed.get(block.id);
          if (block.isNew || block.ocr || block.edited || !set) continue;
          const lines = block.lines ?? [];
          if (!lines.some((line) => movedDown(line) !== 0)) continue;
          const wasBlock = printedBlock(block);
          const kept = shiftedLayout(wide, wasBlock, { lines: [], kept: lines, covers: [] }).kept;
          typed.set(block.id, await setOn(block, printed, kept));
        }
      } else {
        // Words of a picture's own text moved down: laid out again where the page now stands, as the editor lays them out.
        const again = new Map<string, Setting2>();
        for (const block of printed.blocks) if (typed.has(block.id)) again.set(block.id, await setOn(block, printed));
        keptAs = new Map();
        for (const [id, layout] of await layoutRetyped(printed, (block) => again.get(block.id)!.setting(), shifts, keptAs)) {
          again.get(id)!.layout = layout;
        }
        // What was painted out stays as it was painted.
        for (const [id, set] of again) {
          const wasLayout = typed.get(id)?.layout;
          typed.set(id, { ...set, layout: { ...set.layout, took: wasLayout?.took ?? set.layout.took, over: wasLayout?.over ?? set.layout.over } });
        }
      }
    }
    // A block set smaller only changes its shown size, not where anything stands: the first layout, in the size it
    // was set at, is the one to draw. Only words moved to make room are laid out again, where the page now stands.
    if (printed !== page && shifts.length) {
      typed.clear();
      afresh = await layOut(printed, shifts, (keptAs = new Map()));
      for (const [id, each] of keptAs) keptAs.set(id, { ...each, block: printed.blocks.find((block) => block.id === id) ?? each.block });
    }
    if (!only && !original && printed !== page && shifts.length) {
      // The picture's words were set at another size: what they ran over is bare now, before anything is set there.
      bare = took();
      paintCovers(printedOn, source(page), coversOf());
      if (bare.length) erasePrinted(printedOn, bare);
    }
    for (const block of printed.blocks) {
      const set = typed.get(block.id);
      if (set && !set.layout.moved) set.layout = shiftedLayout(shifts, block, set.layout);
    }
    if (!only && !original) {
      // Printed lines new words were set over stay bare, as they were painted out.
      bare = [...bare, ...took()];
      if (bare.length) erasePrinted(printedOn, bare);
    }
  }
  if (only && shifts.length) {
    // The canvas holds the whole page, so a block that only moved down must be
    // painted out where it was printed or its words would appear twice: at
    // their old place, in the rendered page, and at their new one, drawn below.
    // Its printed lines are painted out whole, glyphs and halos alike.
    const moved: TextBlock[] = [];
    for (const block of printed.blocks) {
      if (block.isNew || block.edited || !block.lines?.length) continue;
      const gone = typed.has(block.id)
        ? block.lines.some((line) => shiftAt(shifts, line.x + line.width / 2, line.baseline) !== 0)
        : !block.ocr && shiftOf(shifts, printedBlock(block)) !== 0;
      if (gone) moved.push(block);
    }
    if (moved.length) {
      context.save();
      context.setTransform(canvas.width / page.width, 0, 0, canvas.height / page.height, 0, 0);
      for (const block of moved) {
        await eraseFromBare(context, page, block, block.lines!, input, typed.get(block.id) ?? (await setOn(block, printed)));
      }
      context.restore();
      for (const block of moved) paintCovers(context, page, coverLinesOf(block, block.lines!, []));
    }
  }

  context.save();
  context.setTransform(canvas.width / page.width, 0, 0, canvas.height / page.height, 0, 0);

  for (const block of printed.blocks) {
    const done = composed.get(block.id);
    const set = typed.get(block.id);
    // The picture's own lettering is set on it already, and words that only stayed where they were printed, in the picture's own pixels.
    if (done && (block.ocr || (done.placed.length > 0 && done.placed.every((piece) => !piece.typeset)))) continue;
    // Words compose left for the caller to set: drawn where it placed them, in the block's face.
    if (done) {
      if (done.placed.some((piece) => piece.typeset)) drawPlaced(context, block, done.resolved, done.placed);
      continue;
    }
    if (only && !set) {
      // Nothing changed in this block: only its place in the page is drawn, if it moved.
      if (shifts.length && !block.isNew && !block.ocr && !block.edited && block.lines?.length) {
        if (shiftOf(shifts, printedBlock(block)) !== 0) drawAsMoved(context, block, printed, shifts, input);
      }
      continue;
    }
    if (!block.isNew && !block.edited && !set) {
      // Words that only moved down as they were printed, where the page has moved since they were printed.
      if (!only && shifts.length && !block.ocr && block.lines?.length && shiftOf(shifts, printedBlock(block)) !== 0) {
        drawAsMoved(context, block, printed, shifts, input);
      }
      continue;
    }
    if (set && set.layout.stand !== undefined && block.lines?.length && block.original && !block.isNew && !block.ocr) {
      // Words of a picture set where they were printed: in the face and size they were printed in, where the page has them.
      const by = shiftOf(shifts, printedBlock(block));
      drawText(context, block, await asPrintedText(context, block, source(printed), block.lines, by, set.setting(), input));
      continue;
    }
    if (block.ocr && set && !block.isNew) {
      // Words of a picture: drawn in the block's own face, in their new place. Set afresh, each line in the size it
      // was set at, where the page was made bare of all that was printed there.
      const size = set.layout.reset && set.layout.size !== undefined ? set.layout.size : Math.min(block.fontSize, displaySizeOf(block), block.fittedSize ?? Infinity);
      const value = block.text.trim() || block.originalText;
      // In the weight and slant as rendered, measured on the untouched page,
      // not only in the face the picture was matched to (see above).
      const reading = await readBlockStyle(pristineContext, block, pristineContext.canvas.height / page.height, input.fonts ?? []);
      const styled =
        reading.bold === undefined && reading.italic === undefined
          ? block
          : {
              ...block,
              ...(reading.bold !== undefined ? { bold: reading.bold } : {}),
              ...(reading.italic !== undefined ? { italic: reading.italic } : {}),
            };
      const resolved = resolveFont(styled, value, input.fonts ?? []);
      await loadFonts(resolved, value);
      drawLines(context, block, resolved, size, setLinesOf(set.layout), set.measure);
      continue;
    }
    if (!set && shifts.length && !block.isNew && !block.ocr) {
      drawAsMoved(context, block, printed, shifts, input);
      continue;
    }
    const size = Math.min(block.fontSize, displaySizeOf(block), block.fittedSize ?? Infinity);
    let drawnSet = set ?? (await setOn(size === block.fontSize ? block : { ...block, fontSize: size }, printed));
    // A dragged block's kept lines are set again at their new place with the
    // rest: left as printed pixels they would stand at the old place, where
    // they were painted out above.
    if (movedOf(block) && drawnSet.layout.kept.length) {
      drawnSet = {
        ...drawnSet,
        layout: {
          ...drawnSet.layout,
          lines: [
            ...drawnSet.layout.lines,
            ...drawnSet.layout.kept.map((line) => ({ text: line.text, x: line.x, baseline: line.baseline, width: line.width })),
          ],
        },
      };
    }
    // A PDF block whose font the page was rendered in without carrying it
    // (a built-in font, or one not stored in the file): a substitute face is
    // only metrically alike — lighter where the print was bold, upright
    // where it leaned. Its own printed letters, cut from the page as
    // rendered, are the exact face, weight and slant; letters the page
    // never showed are fitted to them. Embedded fonts draw exactly as
    // they are, so they keep the typeset path. Only while the words are
    // still set as they were printed: a face, weight or slant chosen in
    // the panel is the typeset path's to honour.
    const asPrinted =
      !block.ocr &&
      !block.isNew &&
      block.original &&
      block.lines?.length &&
      resolveFont(block, block.text.trim() || block.originalText, input.fonts ?? []).origin !== "embedded" &&
      block.bold === block.original.bold &&
      block.italic === block.original.italic &&
      block.fontFamily === block.original.fontFamily &&
      (block.docFont ?? "") === (block.original.docFont ?? "");
    // The weight and slant as rendered, read off the pristine page: the
    // flags of a font the file doesn't carry may say neither, and the
    // settled drawing must not flip away from the face the words were just
    // seen in — neither for the letters fitted to the print below, nor for
    // typesetting where no letters could be cut.
    let styleBlock = block;
    if (asPrinted && drawnSet.layout.lines.length) {
      const reading = await readBlockStyle(pristineContext, block, pristineContext.canvas.height / page.height, input.fonts ?? []);
      if (reading.bold !== undefined || reading.italic !== undefined) {
        styleBlock = {
          ...block,
          ...(reading.bold !== undefined ? { bold: reading.bold } : {}),
          ...(reading.italic !== undefined ? { italic: reading.italic } : {}),
          original: block.original
            ? {
                ...block.original,
                bold: reading.bold ?? block.original.bold,
                italic: reading.italic ?? block.original.italic,
              }
            : block.original,
        };
        if (styleBlock.bold !== block.bold || styleBlock.italic !== block.italic) {
          // Set in the measured face, laid out where the block was laid out.
          const fresh = await setOn({ ...styleBlock, fontSize: size }, printed);
          drawnSet = { ...fresh, layout: drawnSet.layout };
        }
      }
    }
    if (
      asPrinted &&
      drawnSet.layout.lines.length &&
      drawnSet.layout.lines.every((line) => Math.abs((line.size ?? drawnSet.layout.size ?? size) / size - 1) < 0.02)
    ) {
      const own = await drawOwnLetters(context, pristineContext, page, source(printed), styleBlock, drawnSet, size);
      if (own) continue;
    }
    drawText(context, styleBlock, drawnSet, input.fonts ?? []);
  }
  context.restore();
  return { canvas, composed, shown: printed, shifts };
}

/**
 * Set a changed block's new words in the letters cut from the page as it was
 * rendered: the exact face, weight and slant the print used, where a
 * substitute font — however metrically alike — draws them lighter or
 * upright. Letters the page never showed are fitted to those. Returns false
 * where there is nothing to cut, leaving the caller to typeset.
 */
async function drawOwnLetters(
  context: CanvasRenderingContext2D,
  pristine: CanvasRenderingContext2D,
  page: PageState,
  printedPage: PageState,
  block: TextBlock,
  set: Setting2,
  size: number,
): Promise<boolean> {
  const sx = context.canvas.width / page.width;
  const sy = context.canvas.height / page.height;
  if (size * sy < 12) return false;
  // Where a printed line's words weren't read off, their places are the
  // line's own width shared out as the words measure — exact for the
  // built-in fonts this serves, and near enough elsewhere: letters are cut
  // by their ink inside each word's patch, not by the patch's edges.
  const wordsOf = (line: TextLine) => {
    if (line.words?.length) return line.words;
    const tokens = [...line.text.matchAll(/\S+|\s+/g)].map((each) => each[0]);
    const widths = tokens.map((token) => set.measure(token));
    const total = widths.reduce((sum, width) => sum + width, 0);
    const scale = total > 0 ? line.width / total : 1;
    let x = line.x;
    const words: NonNullable<TextLine["words"]> = [];
    tokens.forEach((token, index) => {
      const width = widths[index] * scale;
      if (token.trim()) words.push({ text: token, x, width });
      x += width;
    });
    return words;
  };
  // Cut from where the words were printed, however far the block was
  // dragged from there: the letters are on the pristine page at their
  // printed places, and the layout lines they are painted into stand where
  // the block stands now.
  const clone: TextBlock = {
    ...block,
    fontSize: size,
    lines: printedLinesOf(block).map((line) => ({ ...line, words: wordsOf(line) })),
  };
  let lettering: Awaited<ReturnType<typeof letteringFor>>;
  try {
    lettering = await letteringFor(pristine, pristine.canvas, printedPage, clone, true);
  } catch {
    return false;
  }
  if (!lettering) return false;
  // A lettering set wholesale from a matched look-alike, or one that must
  // fit letters the page never showed from that look-alike, would change
  // the changed words' face the moment the block settles — away from the
  // face they were just dragged in. Leave those to typesetting in the
  // measured face, where every letter is set alike.
  if (lettering.matched || lettering.missing(block.text).length) return false;
  const fill = (bar: ReturnType<typeof barsOf>[number]) => {
    context.fillStyle = bar.color;
    context.fillRect(bar.x, bar.y, bar.width, bar.height);
  };
  for (const line of set.layout.lines) {
    const at = line.size ?? set.layout.size ?? size;
    barsOf(line, at, "under").forEach(fill);
    lettering.paint(
      context,
      line.text,
      line.x * sx,
      line.baseline * sy,
      block.angle ?? 0,
      line.mark?.color ?? block.color,
      line.mark ? { bold: line.mark.bold, italic: line.mark.italic } : undefined,
    );
    barsOf(line, at, "over").forEach(fill);
  }
  return true;
}

/** A line of the PDF's own text, printed in the page as it was, now set lower down. */
async function drawAsMoved(
  context: CanvasRenderingContext2D,
  block: TextBlock,
  printed: PageState,
  shifts: Shift[],
  input: Fonts,
) {
  const wasBlock = printedBlock(block);
  const lines = shiftedLayout(shifts, wasBlock, { lines: [], kept: block.lines ?? [], covers: [] }).kept;
  drawText(context, block, await setText(context, { ...block, lines }, printed, input, lines));
}

/** Where the printed lines of a block were, as a cover for `erasePrinted`. */
function coverLinesOf(block: TextBlock, lines: TextLine[], at: Shift[]): Area[] {
  const own = block.original?.fontSize ?? block.fontSize;
  const first = lines[0];
  if (!first) return [];
  const x0 = Math.min(...lines.map((line) => line.x)) - own * 0.3;
  const x1 = Math.max(...lines.map((line) => line.x + line.width)) + own * 0.3;
  const top = first.baseline - own * 0.95;
  const bottom = lines[lines.length - 1].baseline + own * 0.3;
  const middle = first.x + first.width / 2;
  const slope = slopeOf(block);
  const was = shiftAt(at, middle, first.baseline) + shiftAt(at, middle, first.baseline + slope * (x1 - first.x) - own * 0.5);
  // In tightly set text the cover stops short of the lines either side,
  // whose letters it would otherwise clip as this line comes out.
  const printed = printedLinesOf(block);
  const above = [...printed].filter((line) => line.baseline < first.baseline - 0.01).pop();
  const below = printed.find((line) => line.baseline > lines[lines.length - 1].baseline + 0.01);
  let y0 = top;
  let y1 = bottom;
  if (below) y1 = Math.min(y1, (below.top ?? below.baseline - own * 0.8) - own * 0.02);
  if (above) y0 = Math.max(y0, (above.top ?? above.baseline - own * 0.8) + (above.height ?? own * 0.3) + own * 0.02);
  if (y1 - y0 < own * 0.35) {
    y0 = top;
    y1 = bottom;
  }
  return [{ x: x0, y: y0 + was, width: x1 - x0, height: y1 - y0, color: block.background }];
}

/** The canvas of a drawing saved as JPEG or PNG. */
export function drawingFile(canvas: HTMLCanvasElement, format: "jpg" | "png"): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, format === "png" ? "image/png" : "image/jpeg", 0.96));
}
