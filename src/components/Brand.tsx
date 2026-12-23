import Link from "next/link";
import { cn } from "@/lib/format";

/** The folded-paper U. The files in public/brand and src/app are one artwork. */
export function LogoMark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/mark.webp"
      width={36}
      height={36}
      alt=""
      draggable={false}
      className={cn("h-9 w-9 flex-none rounded-[8px]", className)}
    />
  );
}

export function Brand({
  href = "/",
  className,
  compact = false,
  responsive = false,
}: {
  href?: string;
  className?: string;
  compact?: boolean;
  responsive?: boolean;
}) {
  return (
    <Link
      href={href}
      aria-label="Unfold home"
      className={cn("group inline-flex items-center gap-2.5", className)}
    >
      <LogoMark className="shadow-[0_2px_6px_rgba(22,33,28,0.22)] transition-transform duration-300 group-hover:-rotate-3" />
      <span
        className={cn(
          "font-serif text-[22px] font-semibold leading-none tracking-[-0.02em] text-ink",
          compact && "text-[20px]",
          responsive && "hidden sm:inline",
        )}
      >
        Unfold
      </span>
    </Link>
  );
}
