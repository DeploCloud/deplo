"use client";

import { useTranslations } from "next-intl";

import { DeploLogo, DeploMark } from "@/components/logo";
import { PRODUCT, type PublicBrand } from "@/lib/branding/current";
import { useInPreview } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { useBrand } from "./brand-provider";

// Where the branding editor pins its dots.
const spot = (name: string) => ({ "data-brand-spot": name });

type Shown = Pick<PublicBrand, "name" | "logoLight" | "logoDark" | "icon">;

// The instance's wordmark: its uploaded logo, its name, or Deplo's own. `brand` previews a draft.
export function BrandLogo({
  className,
  brand,
}: {
  className?: string;
  brand?: Shown;
}) {
  const live = useBrand();
  const { name, logoLight, logoDark } = brand ?? live;
  if (logoLight || logoDark) {
    const img = (src: string, theme: string) => (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={name}
        draggable={false}
        className={cn("h-[1.4em] w-auto max-w-[12em] object-contain", theme)}
      />
    );
    return (
      <span
        {...spot("logo")}
        className={cn("inline-flex items-center", className)}
      >
        {img(logoLight ?? logoDark!, logoDark ? "dark:hidden" : "")}
        {logoDark && img(logoDark, "hidden dark:block")}
      </span>
    );
  }
  if (name !== PRODUCT)
    return (
      <span
        {...spot("logo")}
        className={cn(
          "inline-block max-w-[12em] truncate text-[1.1em] leading-[1.4em] font-semibold tracking-tight text-foreground",
          className,
        )}
      >
        {name}
      </span>
    );
  return <DeploLogo {...spot("logo")} className={className} />;
}

// The square mark: the uploaded icon, the name's first letter, or Deplo's.
export function BrandMark({
  className,
  size = 20,
  brand,
}: {
  className?: string;
  size?: number;
  brand?: Shown;
}) {
  const live = useBrand();
  const { name, icon } = brand ?? live;
  if (icon)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={icon}
        alt=""
        aria-hidden
        draggable={false}
        width={size}
        height={size}
        className={cn("shrink-0 rounded-[22%] object-contain", className)}
      />
    );
  if (name !== PRODUCT)
    return (
      <span
        aria-hidden
        style={{ width: size, height: size, fontSize: size * 0.6 }}
        className={cn(
          "grid shrink-0 place-items-center rounded-[22%] bg-foreground leading-none font-semibold text-background",
          className,
        )}
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
    );
  return <DeploMark size={size} className={className} />;
}

// "Powered by Deplo" beside a brand of the instance's own, until the switch turns it off.
export function PoweredBy({ className }: { className?: string }) {
  const t = useTranslations("shell");
  const { showPoweredBy } = useBrand();
  // The editor keeps its place while off, so the dot does not jump.
  const preview = useInPreview();
  if (!showPoweredBy && !preview) return null;
  return (
    <a
      {...spot("powered-by")}
      aria-hidden={!showPoweredBy || undefined}
      href="https://deplo.build"
      target="_blank"
      rel="noreferrer"
      className={cn(
        "text-xs whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground",
        className,
        !showPoweredBy && "invisible",
      )}
    >
      {t("poweredBy", { product: PRODUCT })}
    </a>
  );
}
