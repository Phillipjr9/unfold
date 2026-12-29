import type { ReactNode } from "react";
import { cn } from "@/lib/format";

/**
 * Icons, drawn plainly: flat line drawings in the surrounding text colour,
 * and real letters where the mark is a letter (B, I, 123, OCR). The old
 * blue 3D picture tiles are gone; their file names live on only as keys
 * here. The coloured file/brand `.svg` artwork is still shown as-is.
 * Always decorative: the words beside it, or the button's label, say what
 * it means.
 */
const GLYPHS: Record<string, ReactNode> = {
  "close.webp": (
    <>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </>
  ),
  "menu.webp": (
    <>
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h16" />
    </>
  ),
  "check.webp": <path d="M5 12.5l4.5 4.5L19 7.5" />,
  "cursor.webp": <path d="M6 3l13 8.5-6.8.8L9.5 19z" />,
  "lock.webp": (
    <>
      <path d="M5 11h14v9H5z" />
      <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
      <circle cx="12" cy="15.5" r="1" />
    </>
  ),
  "plus.webp": (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  "minus.webp": <path d="M5 12h14" />,
  "dropdown.webp": <path d="M6 9l6 6 6-6" />,
  "arrow-right.webp": (
    <>
      <path d="M4 12h15" />
      <path d="M13 6l6 6-6 6" />
    </>
  ),
  "arrow-out.webp": (
    <>
      <path d="M7 17L17 7" />
      <path d="M9 7h8v8" />
    </>
  ),
  "prev.webp": <path d="M14 6l-6 6 6 6" />,
  "next.webp": <path d="M10 6l6 6-6 6" />,
  "up.webp": <path d="M6 14l6-6 6 6" />,
  "down.webp": <path d="M6 10l6 6 6-6" />,
  "undo.webp": (
    <>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </>
  ),
  "redo.webp": (
    <>
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9H10a6 6 0 0 0 0 12h3" />
    </>
  ),
  "reset.webp": (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </>
  ),
  "history.webp": (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l3 2" />
    </>
  ),
  "download.webp": (
    <>
      <path d="M12 4v11" />
      <path d="M7 11l5 5 5-5" />
      <path d="M5 20h14" />
    </>
  ),
  "share.webp": (
    <>
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M8.2 10.8l7.6-3.6" />
      <path d="M8.2 13.2l7.6 3.6" />
    </>
  ),
  "folder.webp": (
    <path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
  ),
  "files.webp": (
    <>
      <rect x="4" y="4" width="12" height="14" rx="2" />
      <path d="M8 4h10a2 2 0 0 1 2 2v12" />
    </>
  ),
  "text.webp": (
    <>
      <path d="M5 6h14" />
      <path d="M5 11h14" />
      <path d="M5 16h9" />
    </>
  ),
  "pencil.webp": (
    <>
      <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z" />
      <path d="M14.5 6.5l3 3" />
    </>
  ),
  "trash.webp": (
    <>
      <path d="M5 7h14" />
      <path d="M9 7V4h6v3" />
      <path d="M6 7l1 13h10l1-13" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </>
  ),
  "warning.webp": (
    <>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4" />
      <path d="M12 17.5h.01" />
    </>
  ),
  "sparkles.webp": (
    <>
      <path
        fill="currentColor"
        stroke="none"
        d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z"
      />
      <path
        fill="currentColor"
        stroke="none"
        d="M18.5 13.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"
      />
    </>
  ),
  "clipboard.webp": (
    <>
      <rect x="6" y="4" width="12" height="17" rx="2" />
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <path d="M9 12h6" />
      <path d="M9 16h4" />
    </>
  ),
  "sign.webp": (
    <>
      <path d="M4 16c2-5 4-5 5 0s3 4 5-1c1.2-3 3-4 6-3" />
      <path d="M4 20h16" />
    </>
  ),
  "run.webp": <path d="M8 5v14l11-7z" />,
  "fit.webp": (
    <>
      <path d="M4 9V4h5" />
      <path d="M20 9V4h-5" />
      <path d="M4 15v5h5" />
      <path d="M20 15v5h-5" />
    </>
  ),
  "zoom-in.webp": (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-4.5-4.5" />
      <path d="M11 8.5v5" />
      <path d="M8.5 11h5" />
    </>
  ),
  "zoom-out.webp": (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-4.5-4.5" />
      <path d="M8.5 11h5" />
    </>
  ),
  "page-add.webp": (
    <>
      <path d="M7 3h7l4 4v14H7z" />
      <path d="M14 3v4h4" />
      <path d="M12 12v6" />
      <path d="M9 15h6" />
    </>
  ),
  "duplicate.webp": (
    <>
      <rect x="9" y="9" width="10" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  "align-left.webp": (
    <>
      <path d="M4 6h16" />
      <path d="M4 10h10" />
      <path d="M4 14h16" />
      <path d="M4 18h10" />
    </>
  ),
  "align-center.webp": (
    <>
      <path d="M4 6h16" />
      <path d="M7 10h10" />
      <path d="M4 14h16" />
      <path d="M7 18h10" />
    </>
  ),
  "align-right.webp": (
    <>
      <path d="M4 6h16" />
      <path d="M10 10h10" />
      <path d="M4 14h16" />
      <path d="M10 18h10" />
    </>
  ),
  "picture.webp": (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M3 17l5-4 4 3 3-2 6 5" />
    </>
  ),
  "edit-image.webp": (
    <>
      <rect x="3" y="6" width="17" height="13" rx="2" />
      <circle cx="8.5" cy="10.5" r="1.5" />
      <path d="M3 16l4.5-3.5 3.5 2.5 2.5-1.8 3.5 2.8" />
      <path d="M16.5 3.5l4 4L13 15H9.5v-3.5z" />
    </>
  ),
  "add-image.webp": (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M3 17l5-4 4 3 3-2 6 5" />
      <path d="M17 13.5v4" />
      <path d="M15 15.5h4" />
    </>
  ),
  "bookmark-tabs.webp": (
    <>
      <path d="M7 4h10v16l-5-3.5L7 20z" />
      <path d="M10 9h4" />
    </>
  ),
  "scissors.webp": (
    <>
      <circle cx="7" cy="7" r="2.5" />
      <circle cx="7" cy="17" r="2.5" />
      <path d="M9.2 9L20 19" />
      <path d="M9.2 15L20 5" />
    </>
  ),
  "shuffle.webp": (
    <>
      <path d="M4 6h4l7 12h5" />
      <path d="M4 18h4l2.5-4.3" />
      <path d="M13.5 9.7L16 6h4" />
      <path d="M17 3l3 3-3 3" />
      <path d="M17 15l3 3-3 3" />
    </>
  ),
  "rotate.webp": (
    <>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20 3v5h-5" />
    </>
  ),
  "ruler.webp": (
    <g transform="rotate(-18 12 12)">
      <rect x="3" y="9" width="18" height="6" rx="1" />
      <path d="M7 9v3" />
      <path d="M11 9v3" />
      <path d="M15 9v3" />
    </g>
  ),
  "clamp.webp": (
    <>
      <path d="M3 12h7" />
      <path d="M7 8l4 4-4 4" />
      <path d="M21 12h-7" />
      <path d="M17 8l-4 4 4 4" />
    </>
  ),
  "droplet.webp": (
    <path d="M12 3s6 7 6 11a6 6 0 1 1-12 0c0-4 6-11 6-11z" />
  ),
  "sponge.webp": (
    <>
      <path d="M7 17l-4-4L13 3l8 8-4 6z" />
      <path d="M4 21h16" />
    </>
  ),
  "memo.webp": (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M9 12h6" />
      <path d="M9 16h6" />
    </>
  ),
};

/** Marks that are letters themselves, set as ordinary text. */
const TEXT_GLYPHS: Record<
  string,
  { text: string; className: string; scale: number }
> = {
  "bold.webp": { text: "B", className: "font-sans font-extrabold", scale: 0.95 },
  "italic.webp": { text: "I", className: "font-serif italic font-semibold", scale: 1 },
  "numbers.webp": { text: "123", className: "font-sans font-bold", scale: 0.5 },
  "ocr.webp": { text: "OCR", className: "font-sans font-bold", scale: 0.4 },
};

export function Icon({
  name,
  size = 20,
  className,
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  const text = TEXT_GLYPHS[name];
  if (text) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex flex-none select-none items-center justify-center leading-none",
          text.className,
          className,
        )}
        style={{ width: size, height: size, fontSize: size * text.scale }}
      >
        {text.text}
      </span>
    );
  }

  const glyph = GLYPHS[name];
  if (glyph) {
    return (
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn("inline-block flex-none", className)}
        style={{ width: size, height: size }}
      >
        {glyph}
      </svg>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/icons/${name}`}
      width={size}
      height={size}
      alt=""
      loading="lazy"
      draggable={false}
      className={cn("inline-block flex-none object-contain", className)}
      style={{ width: size, height: size }}
    />
  );
}
