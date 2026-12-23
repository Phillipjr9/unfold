"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import type { DocumentFont } from "@/lib/fonts/document";
import { barsOf, firstBaseline, growthsOf, layoutRetyped, retypedBlocks, textBox, type Layout, type Setting } from "@/lib/fonts/layout";
import { ligate } from "@/lib/fonts/ligatures";
import { joinsOf, resolveFont } from "@/lib/fonts/resolve";
import { clamp, cn } from "@/lib/format";
import { canvasFrom, loadImage } from "@/lib/image/cleanup";
import { composePicture, type Composed } from "@/lib/image/compose";
import { shiftedBlock, shiftedLayout, type Shift } from "@/lib/image/reflow";
import type { PageState, TextBlock } from "@/lib/types";

export type PageCanvasProps = {
  page: PageState;
  imageUrl?: string;
  fonts: DocumentFont[];
  scale: number;
  selectedBlockId: string | null;
  addTextMode: boolean;
  onSelectBlock: (blockId: string | null) => void;
  onPlaceText: (x: number, y: number) => void;
  /** How the changed text of a picture was last drawn. */
  onComposed?: (composed: Map<string, Composed>) => void;
};

/** A block read from a picture whose words or style have changed. */
const isRedrawn = (block: TextBlock) => Boolean(block.ocr && block.edited && !block.isNew);

const NO_SHIFTS: Shift[] = [];

/**
 * While such blocks exist, draw the picture the way it will be saved: the same
 * code takes out the old words and sets the new ones, added text included. It
 * also draws the page when retyped text has to push what follows out of its way.
 */
function useRedrawnPicture(
  page: PageState,
  imageUrl: string | undefined,
  fonts: DocumentFont[],
  retyped: Map<string, Retyped>,
  onComposed?: (composed: Map<string, Composed>) => void,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const base = useRef<{ url: string; image: HTMLImageElement } | null>(null);
  const [drawn, setDrawn] = useState<{ composed: Map<string, Composed>; shifts: Shift[] } | null>(null);
  const grown = useMemo(
    () => growthsOf(page, new Map([...retyped].map(([id, { layout }]) => [id, layout]))),
    [page, retyped],
  );
  const needed =
    Boolean(imageUrl) &&
    (grown.length > 0 ||
      page.blocks.some(isRedrawn) ||
      (page.blocks.some((block) => block.ocr) && page.blocks.some((block) => block.isNew)));

  useEffect(() => {
    if (!needed || !imageUrl) return;
    let cancelled = false;
    const draw = async () => {
      if (base.current?.url !== imageUrl) base.current = { url: imageUrl, image: await loadImage(imageUrl) };
      const work = canvasFrom(base.current.image);
      const covers = page.blocks.flatMap((block) =>
        (retyped.get(block.id)?.layout.covers ?? []).map((cover) => ({ ...cover, color: block.background })),
      );
      const result = await composePicture(work.getContext("2d", { willReadFrequently: true })!, page, fonts, {
        picture: base.current.image,
        covers,
        grown,
      });
      const target = canvas.current;
      if (cancelled || !target) return;
      // Swapped in all at once, so typing doesn't flicker.
      target.width = work.width;
      target.height = work.height;
      target.getContext("2d")!.drawImage(work, 0, 0);
      setDrawn(result);
      onComposed?.(result.composed);
    };
    // Redrawing takes a moment, so it waits for a pause rather than slow typing down.
    const timer = window.setTimeout(() => void draw(), base.current?.url === imageUrl ? 120 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [needed, imageUrl, page, fonts, retyped, grown, onComposed]);

  return { canvas, needed, composed: drawn?.composed ?? null, shifts: needed && drawn ? drawn.shifts : NO_SHIFTS, covered: needed && drawn !== null };
}

/** The box around a redrawn block's words as they are now. */
function boundsOf(block: TextBlock, composed: Composed | undefined) {
  const placed = composed?.placed;
  if (!placed?.length) return block;
  const size = block.fontSize;
  const slope = Math.tan(((block.angle ?? 0) * Math.PI) / 180);
  const x = Math.min(...placed.map((piece) => piece.x));
  const y = Math.min(...placed.map((piece) => piece.baseline + Math.min(0, slope * piece.width) - size * 0.9));
  return {
    x,
    y,
    width: Math.max(...placed.map((piece) => piece.x + piece.width)) - x,
    height: Math.max(...placed.map((piece) => piece.baseline + Math.max(0, slope * piece.width) + size * 0.25)) - y,
  };
}

type FontMetrics = { ascent: number; descent: number };

const measured = new Map<string, FontMetrics>();

/** How far a font reaches above and below its baseline, as fractions of its size. */
function fontMetrics(font: string, loads: number): FontMetrics {
  const key = `${loads}|${font}`;
  let metrics = measured.get(key);
  if (!metrics) {
    metrics = { ascent: 0.9, descent: 0.23 };
    const context = document.createElement("canvas").getContext("2d");
    if (context) {
      context.font = font;
      const probe = context.measureText("Hg");
      if (probe.fontBoundingBoxAscent) {
        metrics = { ascent: probe.fontBoundingBoxAscent / 100, descent: probe.fontBoundingBoxDescent / 100 };
      }
    }
    measured.set(key, metrics);
  }
  return metrics;
}

/** Counts font downloads finishing, so measurements are retaken. */
function useFontLoads(): number {
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    const refresh = () => setLoads((count) => count + 1);
    document.fonts.addEventListener("loadingdone", refresh);
    return () => document.fonts.removeEventListener("loadingdone", refresh);
  }, []);
  return loads;
}

type Retyped = { layout: Layout; font: ReturnType<typeof resolveFont> };

/** Where the lines of retyped blocks go, measured as the exports measure them. */
function useRetyped(page: PageState, fonts: DocumentFont[], loads: number): Map<string, Retyped> {
  return useMemo(() => {
    const result = new Map<string, Retyped>();
    const blocks = retypedBlocks(page);
    if (blocks.length === 0 || typeof document === "undefined") return result;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return result;
    const settings = new Map<string, Setting & { font: Retyped["font"] }>();
    for (const block of blocks) {
      const value = block.text.trim();
      const font = resolveFont(block, value || block.originalText, fonts);
      const css = `${font.italic ? "italic " : ""}${font.weight} 100px ${font.css}`;
      const metrics = fontMetrics(css, loads);
      const spacing = (block.letterSpacing ?? 0) * block.fontSize;
      const measure = (text: string) => {
        context.font = css;
        context.fontKerning = "normal";
        return (context.measureText(ligate(text, joinsOf(font))).width * block.fontSize) / 100 + spacing * [...text].length;
      };
      settings.set(block.id, { text: value, measure, metrics, font });
    }
    for (const [id, layout] of layoutRetyped(page, (block) => settings.get(block.id)!)) {
      result.set(id, { layout, font: settings.get(id)!.font });
    }
    return result;
  }, [page, fonts, loads]);
}

/** The box around a retyped block's lines, wherever they now are. */
function reachOf(block: TextBlock, { layout }: Retyped) {
  const lines = [...layout.lines, ...layout.kept];
  // With all its text deleted, the block stays where it was, to be clicked.
  if (lines.length === 0) return block;
  const x = Math.min(...lines.map((line) => line.x));
  const y = Math.min(...lines.map((line) => line.baseline - block.fontSize * 0.9));
  return {
    x,
    y,
    width: Math.max(...lines.map((line) => line.x + line.width)) - x,
    height: Math.max(...lines.map((line) => line.baseline + block.fontSize * 0.25)) - y,
  };
}

function labelFor(block: TextBlock, index: number): string {
  const text = block.text.trim();
  if (!text) return `Edit deleted text block ${index + 1}`;
  return `Edit text: ${text.slice(0, 54)}${text.length > 54 ? "…" : ""}`;
}

/**
 * The visible page is the original rendered as an image. Editable blocks sit on
 * top as transparent hotspots; once a block changes, the original words are
 * covered and the replacement is typed in their place, in the same font and on
 * the same baseline. Everything else on the page is never touched.
 */
export function PageCanvas({
  page,
  imageUrl,
  fonts,
  scale,
  selectedBlockId,
  addTextMode,
  onSelectBlock,
  onPlaceText,
  onComposed,
}: PageCanvasProps) {
  const fontLoads = useFontLoads();
  const retyped = useRetyped(page, fonts, fontLoads);
  const { canvas: drawing, needed: redraws, composed, shifts, covered } = useRedrawnPicture(page, imageUrl, fonts, retyped, onComposed);

  const handleSurfaceClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!addTextMode) {
      onSelectBlock(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / scale, 0, page.width - 12);
    const y = clamp((event.clientY - rect.top) / scale, 0, page.height - 12);
    onPlaceText(x, y);
  };

  return (
    <div
      className={cn(
        "relative select-none overflow-hidden rounded-[2px] bg-white",
        addTextMode && "cursor-crosshair",
      )}
      style={{
        width: page.width * scale,
        height: page.height * scale,
        backgroundColor: page.background,
      }}
      data-page-surface="true"
      onClick={handleSurfaceClick}
    >
      {imageUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={imageUrl}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-fill"
        />
      ) : null}
      {redraws ? (
        <canvas
          // A new one for each picture, so another page's drawing never shows.
          key={`${page.id}:${imageUrl}`}
          ref={drawing}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
      ) : null}

      {/* Covers the original ink of changed lines a little past each one,
          where descenders and glyph edges fall. It sits under all the text,
          as it does in the exported PDF. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        {/* A page drawn whole has them painted on it already. */}
        {(covered ? [] : page.blocks).flatMap((block) =>
          (retyped.get(block.id)?.layout.covers ?? []).map((cover, index) => (
            <div
              key={`${block.id}:${index}`}
              data-cover={block.id}
              className="absolute"
              style={{
                left: cover.x * scale,
                top: cover.y * scale,
                width: cover.width * scale,
                height: cover.height * scale,
                backgroundColor: block.background,
              }}
            />
          )),
        )}
      </div>

      <div
        className={cn(
          "absolute inset-0",
          addTextMode && "pointer-events-none",
        )}
      >
        {page.blocks.map((printed, index) => {
          // Where the block is now, if longer text above has moved it.
          const block = printed.isNew || composed?.has(printed.id) ? printed : shiftedBlock(shifts, printed);
          const selected = block.id === selectedBlockId;
          const visible = block.isNew || block.edited;
          // Typeset here, rather than already drawn on the picture.
          const typed =
            visible && !(imageUrl && (isRedrawn(block) || (redraws && composed?.has(block.id))));
          const laid = retyped.get(block.id);
          const own = laid && { ...laid, layout: shiftedLayout(shifts, printed, laid.layout) };
          const label = labelFor(block, index);
          let style: CSSProperties;

          if (own) {
            const area = reachOf(block, own);
            style = {
              left: area.x * scale,
              top: area.y * scale,
              width: Math.max(8, area.width * scale),
              height: Math.max(4, area.height * scale),
              fontSize: Math.max(3, block.fontSize * scale),
              lineHeight: block.lineHeight,
              letterSpacing: block.letterSpacing ? `${block.letterSpacing}em` : undefined,
              // Blocks are set without ligatures, as the export sets them. Where the PDF's
              // own text joins its letters and Unfold's copy of its font is used, join them.
              fontVariantLigatures: own.font.ligatures && !joinsOf(own.font) ? "common-ligatures" : undefined,
              fontFamily: own.font.css,
              fontWeight: own.font.weight,
              fontStyle: own.font.italic ? "italic" : "normal",
              textAlign: "left",
              color: block.color,
            };
          } else if (!typed) {
            const area = visible ? boundsOf(block, composed?.get(block.id)) : block;
            style = {
              left: area.x * scale,
              top: area.y * scale,
              width: Math.max(8, area.width * scale),
              height: Math.max(4, area.height * scale),
              overflow: "hidden",
              color: "transparent",
            };
          } else {
            const font = resolveFont(block, block.text, fonts);
            const slant = font.italic ? "italic " : "";
            const metrics = fontMetrics(`${slant}${font.weight} 100px ${font.css}`, fontLoads);
            const box = textBox(block, page);
            // Put the CSS baseline where the printed one is.
            const top =
              firstBaseline(block, metrics.ascent, metrics.descent) -
              (block.fontSize * (block.lineHeight + metrics.ascent - metrics.descent)) / 2;
            const bottom = block.y + block.height;
            style = {
              left: box.x * scale,
              top: top * scale,
              width: Math.max(8, box.width * scale),
              minHeight: Math.max(4, (bottom - top) * scale),
              fontSize: Math.max(3, block.fontSize * scale),
              lineHeight: block.lineHeight,
              letterSpacing: block.letterSpacing ? `${block.letterSpacing}em` : undefined,
              fontFamily: font.css,
              fontWeight: font.weight,
              fontStyle: slant ? "italic" : "normal",
              textAlign: block.align,
              color: block.color,
            };
          }

          return (
            <button
              key={block.id}
              type="button"
              aria-label={label}
              title={label}
              className="pdf-block"
              data-block-id={block.id}
              data-selected={selected}
              data-edited={visible}
              style={style}
              onClick={(event) => {
                if (addTextMode) return;
                event.stopPropagation();
                onSelectBlock(block.id);
              }}
            >
              {own ? (
                own.layout.lines.map((line, position) => {
                  const area = reachOf(block, own);
                  const size = Math.max(3, block.fontSize * scale);
                  const bars = (layer: "under" | "over") =>
                    barsOf(line, block.fontSize, layer).map((bar, index) => (
                      <span
                        key={`${layer}:${index}`}
                        aria-hidden="true"
                        className="absolute"
                        style={{
                          left: (bar.x - area.x) * scale,
                          top: (bar.y - area.y) * scale,
                          width: bar.width * scale,
                          height: Math.max(1, bar.height * scale),
                          backgroundColor: bar.color,
                        }}
                      />
                    ));
                  return (
                    <Fragment key={position}>
                      {bars("under")}
                      <span
                        className="absolute whitespace-pre"
                        style={{
                          left: (line.x - area.x) * scale,
                          top: (line.baseline - area.y) * scale - size,
                          lineHeight: 0,
                          wordSpacing: line.spread ? line.spread * scale : undefined,
                          color: line.mark?.color,
                        }}
                      >
                        {/* A strut ending on the baseline. CSS line boxes round the
                            font's ascent, which would move the text off the printed line. */}
                        <i aria-hidden="true" className="inline-block align-baseline" style={{ height: size }} />
                        {ligate(line.text, joinsOf(own.font))}
                      </span>
                      {bars("over")}
                    </Fragment>
                  );
                })
              ) : typed ? (
                block.text.length > 0 ? (
                  // A block of its own, so the button doesn't centre it.
                  <span className="block">{block.text}</span>
                ) : (
                  <span aria-hidden="true">&nbsp;</span>
                )
              ) : (
                <span className="sr-only">{block.text}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
