"use client";

import type { PointerEvent, ReactNode } from "react";

/**
 * Feeds the pointer position to every `.hp-spot` card inside, which draw a
 * soft highlight there (see home.css).
 */
export function Spotlight({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    for (const card of event.currentTarget.querySelectorAll<HTMLElement>(".hp-spot")) {
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
      card.style.setProperty("--my", `${event.clientY - rect.top}px`);
    }
  };

  return (
    <div className={className} onPointerMove={onPointerMove}>
      {children}
    </div>
  );
}
