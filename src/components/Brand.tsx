import Link from "next/link";
import { cn } from "@/lib/format";

/** The folded-paper U, with no background. The files in public/brand and src/app are one artwork. */
export function LogoMark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/mark.webp"
      width={28}
      height={32}
      alt=""
      draggable={false}
      className={cn("h-8 w-auto flex-none", className)}
    />
  );
}

export function Brand({
  href = "/",
  className,
  compact = false,
  responsive = false,
  light = false,
}: {
  href?: string;
  className?: string;
  compact?: boolean;
  responsive?: boolean;
  /** For dark backgrounds. */
  light?: boolean;
}) {
  return (
    <Link
      href={href}
      aria-label="DocUnfold home"
      className={cn("group inline-flex items-center gap-2.5", className)}
    >
      <LogoMark className="transition-transform duration-300 group-hover:-rotate-3" />
      <span
        className={cn(
          "font-serif text-[22px] font-semibold leading-none tracking-[-0.02em]",
          light ? "text-paper" : "text-ink",
          compact && "text-[20px]",
          responsive && "hidden sm:inline",
        )}
      >
        DocUnfold
      </span>
    </Link>
  );
}
