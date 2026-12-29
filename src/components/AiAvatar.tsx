import Image from "next/image";
import { cn } from "@/lib/format";

/**
 * The reference-inspired robot identity used beside DocUnfold AI. Keeping this in
 * one component makes the workspace and landing page use the same artwork.
 */
export function AiAvatar({
  size = 34,
  busy = false,
  className,
}: {
  size?: number;
  busy?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      title="DocUnfold AI assistant"
      data-ai-avatar="true"
      data-busy={busy}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#6bdcff]/45 bg-[#081332] shadow-[0_0_12px_rgba(73,178,255,0.22)]",
        busy && "animate-pulse",
        className,
      )}
      style={{ width: size, height: size }}
    >
      <Image
        src="/images/unfold-ai-robot.webp"
        alt=""
        width={512}
        height={512}
        unoptimized
        className="h-full w-full object-cover"
        style={{ objectPosition: "52% 43%" }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-white/12"
      />
    </span>
  );
}
