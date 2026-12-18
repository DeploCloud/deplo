import { Package } from "lucide-react";
import { LogoImage } from "@/components/shared/project-logo";
import { plateClass } from "@/components/templates/veil";
import type { LogoAccent } from "@/lib/templates/logo-color";
import { cn } from "@/lib/utils";

/** A template's logo as an app icon: a solid tile, or frosted where it sits on an image. */
export function LogoTile({
  src,
  accent,
  size,
  logoSize,
  className,
  glass = false,
}: {
  src: string | null;
  accent?: LogoAccent | null;
  size: number;
  logoSize: number;
  className?: string;
  glass?: boolean;
}) {
  return (
    <div
      style={{ width: size, height: size }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl",
        glass ? "bg-background/40 shadow-lg backdrop-blur-md" : "bg-secondary",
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

/** The logo again, blurred into a light behind it. */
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
