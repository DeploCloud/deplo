import { Package } from "lucide-react";
import { LogoImage } from "@/components/shared/project-logo";
import { plateClass, veilProps } from "@/components/templates/veil";
import type { LogoAccent } from "@/lib/templates/logo-color";
import { cn } from "@/lib/utils";

export function LogoTile({
  src,
  accent,
  size,
  logoSize,
  className,
  flat = false,
  glass = false,
}: {
  src: string | null;
  accent?: LogoAccent | null;
  size: number;
  logoSize: number;
  className?: string;
  /** No colour wash behind the logo, for tiles that sit on a card of their own. */
  flat?: boolean;
  /** Frosted, for a tile that sits on an aurora. */
  glass?: boolean;
}) {
  const veil: ReturnType<typeof veilProps> =
    flat || glass ? {} : veilProps(accent, "on");
  return (
    <div
      style={{ ...veil.style, width: size, height: size }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl border border-border",
        glass &&
          "border-foreground/15 bg-background/40 shadow-lg backdrop-blur-md",
        veil.className,
        className,
      )}
    >
      <LogoImage
        src={src}
        size={logoSize}
        className={cn("tpl-logo", plateClass(accent))}
        fallback={<Package className="size-6 text-muted-foreground" />}
      />
    </div>
  );
}

/** The logo again, blurred into a light behind it: the glow a store card wears. */
export function LogoGlow({
  src,
  className,
}: {
  src: string | null;
  className?: string;
}) {
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      aria-hidden
      draggable={false}
      className={cn(
        "pointer-events-none absolute -z-10 object-contain opacity-60 blur-3xl saturate-150 select-none",
        className,
      )}
    />
  );
}
