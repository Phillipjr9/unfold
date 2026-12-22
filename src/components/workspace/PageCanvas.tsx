"use client";

import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent } from "react";
import type { DocumentFont } from "@/lib/fonts/document";
import { firstBaseline, textBox } from "@/lib/fonts/layout";
import { resolveFont } from "@/lib/fonts/resolve";
import { clamp, cn, coverBleed } from "@/lib/format";
import { canvasFrom, changedBlocks, eraseChangedBlocks, loadImage } from "@/lib/image/cleanup";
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
};

/**
 * A picture's background can't be covered with a flat colour, so while blocks
 * read from it are changed, show a copy with their words painted out.
 */
function useCleanedImage(page: PageState, imageUrl?: string): string | undefined {
  const erased = useMemo(() => changedBlocks(page).filter((block) => block.ocr), [page]);
  const key = imageUrl && erased.length > 0 ? `${page.id}:${erased.map((block) => block.id).join()}` : "";
  const [cleaned, setCleaned] = useState<{ key: string; url: string; from: string } | null>(null);

  useEffect(() => {
    if (!key || !imageUrl) return;
    let cancelled = false;
    void (async () => {
      const canvas = canvasFrom(await loadImage(imageUrl));
      eraseChangedBlocks(canvas.getContext("2d", { willReadFrequently: true })!, {
        ...page,
        blocks: erased,
      });
      if (!cancelled) setCleaned({ key, from: imageUrl, url: canvas.toDataURL("image/jpeg", 0.92) });
    })();
    return () => {
      cancelled = true;
    };
    // Typing doesn't change what is erased, so the key stands in for the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, imageUrl]);

  // Until the new copy is ready, keep the last one rather than flash the words.
  if (!key) return imageUrl;
  return cleaned && cleaned.from === imageUrl && cleaned.key.startsWith(`${page.id}:`) ? cleaned.url : imageUrl;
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
}: PageCanvasProps) {
  const shownImage = useCleanedImage(page, imageUrl);
  const fontLoads = useFontLoads();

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
      {shownImage ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={shownImage}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-fill"
        />
      ) : null}

      {/* Covers the original ink of changed blocks a little past each box,
          where descenders and glyph edges fall. It sits under all the text,
          as it does in the exported PDF. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        {page.blocks.map((block) => {
          if (!block.edited || block.isNew || block.ocr) return null;
          const bleed = coverBleed(block);
          return (
            <div
              key={block.id}
              data-cover={block.id}
              className="absolute"
              style={{
                left: (block.x - bleed.x) * scale,
                top: (block.y - bleed.top) * scale,
                width: (block.width + bleed.x * 2) * scale,
                height: (block.height + bleed.top + bleed.bottom) * scale,
                backgroundColor: block.background,
              }}
            />
          );
        })}
      </div>

      <div
        className={cn(
          "absolute inset-0",
          addTextMode && "pointer-events-none",
        )}
      >
        {page.blocks.map((block, index) => {
          const selected = block.id === selectedBlockId;
          const visible = block.isNew || block.edited;
          const label = labelFor(block, index);
          let style: CSSProperties;

          if (!visible) {
            style = {
              left: block.x * scale,
              top: block.y * scale,
              width: Math.max(8, block.width * scale),
              height: Math.max(4, block.height * scale),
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
              // Text that grows past the printed box covers what it runs over,
              // as it does in the exported file.
              ...(block.isNew || block.ocr
                ? {}
                : {
                    backgroundImage: `linear-gradient(to bottom, transparent ${(bottom - top + block.fontSize * 0.35) * scale}px, ${block.background} 0)`,
                    backgroundSize: `${block.width * scale}px 100%`,
                    backgroundPosition: `${(block.x - box.x) * scale}px 0`,
                    backgroundRepeat: "no-repeat",
                  }),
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
              {visible ? (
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
