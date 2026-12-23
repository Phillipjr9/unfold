import { cn } from "@/lib/format";

/**
 * One of the picture icons in public/icons (its README lists where they come
 * from). Always decorative: the words beside it, or the button's label, say
 * what it means. It's inline-block, so hide or show it through a wrapper: a
 * `hidden` passed in className loses to that.
 */
export function Icon({ name, size = 20, className }: { name: string; size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/icons/${name}`}
      width={size}
      height={size}
      alt=""
      // Otherwise every icon in the server's HTML is preloaded ahead of the fonts.
      loading="lazy"
      draggable={false}
      className={cn("inline-block flex-none object-contain", className)}
      style={{ width: size, height: size }}
    />
  );
}
