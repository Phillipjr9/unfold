"use client";

import Image from "next/image";
import { useRef, useState, type PointerEvent } from "react";
import { Icon } from "@/components/Icon";
import { clamp } from "@/lib/format";

// Both images are page one of the sample brief: as imported, and as exported by
// DocUnfold after its "Where we are" paragraph was rewritten. The crop is 540 by
// 520 PDF points from (36, 36), which the outline below is measured against.
const EDITED_BOX = { left: "2.8%", top: "45.3%", width: "94%", height: "14.4%" };

function PageImage({ src, alt }: { src: string; alt: string }) {
  return (
    <Image
      src={src}
      alt={alt}
      fill
      unoptimized
      draggable={false}
      className="pointer-events-none object-cover"
    />
  );
}

export function CompareSlider() {
  const [position, setPosition] = useState(50);
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);

  const moveTo = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const percent = ((event.clientX - rect.left) / rect.width) * 100;
    setPosition(Math.round(clamp(percent, 0, 100)));
  };

  // A range input jumps as soon as a finger lands on it, even when the visitor
  // is only scrolling past, so pointers are handled here. A mouse drags right
  // away; a finger has to move sideways first, or tap.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const mouse = event.pointerType === "mouse";
    press.current = { x: event.clientX, y: event.clientY, dragging: mouse };
    if (mouse) {
      event.currentTarget.setPointerCapture(event.pointerId);
      moveTo(event);
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = press.current;
    if (!start) return;
    if (!start.dragging) {
      const dx = Math.abs(event.clientX - start.x);
      if (dx < 8 || dx < Math.abs(event.clientY - start.y)) return;
      start.dragging = true;
    }
    moveTo(event);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = press.current;
    press.current = null;
    if (!start || start.dragging) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8) {
      moveTo(event);
    }
  };

  return (
    <figure>
      <div className="relative select-none overflow-hidden rounded-[22px] border border-white/15 bg-white shadow-[0_50px_100px_-40px_rgba(0,0,0,0.85)]">
        <div
          className="relative aspect-[27/26] cursor-ew-resize touch-pan-y"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            press.current = null;
          }}
        >
          <div className="absolute inset-0">
            <PageImage
              src="/images/compare-edited.webp"
              alt="The same page after one paragraph was rewritten in DocUnfold"
            />
            <div
              aria-hidden="true"
              className="absolute rounded-md bg-flame/[0.06] outline outline-[1.5px] outline-flame"
              style={EDITED_BOX}
            >
              <span className="absolute bottom-full right-2 rounded-t-md bg-flame px-2 font-mono text-[9px] uppercase leading-4 tracking-[0.14em] text-white">
                Edited
              </span>
            </div>
          </div>
          <div
            className="absolute inset-0"
            style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
          >
            <PageImage src="/images/compare-original.webp" alt="Page one of the sample brief as imported" />
          </div>

          <span className="pointer-events-none absolute bottom-2 left-2 rounded-full bg-ink/80 px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.14em] text-paper sm:bottom-3 sm:left-3 sm:px-2.5 sm:py-1 sm:text-[9px] sm:tracking-[0.16em]">
            Original PDF
          </span>
          <span className="pointer-events-none absolute bottom-2 right-2 rounded-full bg-flame px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.14em] text-white sm:bottom-3 sm:right-3 sm:px-2.5 sm:py-1 sm:text-[9px] sm:tracking-[0.16em]">
            Edited in DocUnfold
          </span>

          <input
            type="range"
            min={0}
            max={100}
            value={position}
            onChange={(event) => setPosition(Number(event.target.value))}
            aria-label="Compare the original page with the one edited in DocUnfold"
            className="peer sr-only"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-ink peer-focus-visible:[&>span]:ring-4 peer-focus-visible:[&>span]:ring-flame"
            style={{ left: `${position}%` }}
          >
            {/* Above the middle, clear of the paragraph that changed. */}
            <span className="absolute left-1/2 top-[37%] flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[11px] shadow-lg">
              <Icon name="fit.webp" size={48} className="max-w-none" />
            </span>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-paper/55">
        The sample brief before and after one rewrite, exported from DocUnfold. Drag to compare.
      </figcaption>
    </figure>
  );
}
