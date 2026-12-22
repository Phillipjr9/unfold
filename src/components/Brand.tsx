import Link from "next/link";
import { cn } from "@/lib/format";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 34"
      aria-hidden="true"
      className={cn("h-8 w-auto", className)}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M6 2.5h13.3L27 10.4V31.5H6V2.5Z" fill="#16211c" />
      <path d="M19.3 2.5v7.9H27" fill="#c8471f" />
      <path d="M19.3 2.5 27 10.4h-7.7V2.5Z" fill="#c8471f" />
      <path
        d="M11 16.2h10.2M11 20.4h7.4M11 24.6h5"
        stroke="#faf7f1"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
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
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-ink/10 bg-paper-3 shadow-[0_2px_0_rgba(22,33,28,0.08)] transition-transform duration-300 group-hover:-rotate-3">
        <LogoMark className="h-[22px] w-auto" />
      </span>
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
