"use client";

import type { CSSProperties, MouseEvent } from "react";
import { clamp, cn, getFontStack } from "@/lib/format";
import type { PageState } from "@/lib/types";

export type PageCanvasProps = {
  page: PageState;
  imageUrl?: string;
  scale: number;
  selectedBlockId: string | null;
  addTextMode: boolean;
  onSelectBlock: (blockId: string | null) => void;
  onPlaceText: (x: number, y: number) => void;
};

/**
 * The visible page is the original PDF page rendered as an image. Editable
 * blocks sit on top as transparent hotspots; once a block changes, the hotspot
 * paints its sampled background colour over the original text and types the
 * replacement in its place. Everything else on the page is never touched.
 */
export function PageCanvas({
  page,
  imageUrl,
  scale,
  selectedBlockId,
  addTextMode,
  onSelectBlock,
  onPlaceText,
}: PageCanvasProps) {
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

      <div
        className={cn(
          "absolute inset-0",
          addTextMode && "pointer-events-none",
        )}
      >
        {page.blocks.map((block, index) => {
          const selected = block.id === selectedBlockId;
          const visible = block.isNew || block.edited;
          const footprint = `${Math.min(54, Math.max(18, Math.round(block.fontSize * 1.7)))}px`;
          const label = block.text.trim()
            ? `Edit text: ${block.text.trim().slice(0, 54)}${
                block.text.trim().length > 54 ? "…" : ""
              }`
            : `Edit deleted text block ${index + 1}`;

          const style: CSSProperties = {
            left: block.x * scale,
            top: block.y * scale,
            width: Math.max(8, block.width * scale),
            minHeight: Math.max(4, block.height * scale),
            fontSize: Math.max(3, block.fontSize * scale),
            lineHeight: block.lineHeight,
            fontFamily: getFontStack(block.fontFamily, block.fontName),
            fontWeight: block.bold ? 700 : 400,
            fontStyle: block.italic ? "italic" : "normal",
            textAlign: block.align,
            color: visible ? block.color : "transparent",
            backgroundColor:
              visible && !block.isNew ? block.background : "transparent",
            ...(visible
              ? {}
              : {
                  height: Math.max(4, block.height * scale),
                  overflow: "hidden",
                  lineHeight: footprint,
                }),
          };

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
                  block.text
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
