import { cn } from "@/lib/utils";
import type { LogoAccent } from "@/lib/templates/logo-color";

export function veilProps(
  accent: LogoAccent | null | undefined,
  lit: "hover" | "on",
): { style?: React.CSSProperties; className?: string } {
  const when = lit === "on" ? "tpl-veil-on" : "tpl-veil-hover";
  if (accent?.hue !== undefined)
    return {
      style: { "--tpl-hue": accent.hue } as React.CSSProperties,
      className: cn("tpl-veil", when),
    };
  if (accent?.tone) return { className: cn("tpl-veil tpl-veil-neutral", when) };
  return {};
}

/** The aurora a banner or a header wears in its logo's hue; grey for a logo with none. */
export function auroraProps(accent: LogoAccent | null | undefined): {
  style?: React.CSSProperties;
  className: string;
} {
  if (accent?.hue !== undefined)
    return {
      style: { "--tpl-hue": accent.hue } as React.CSSProperties,
      className: "tpl-aurora",
    };
  return { className: "tpl-aurora tpl-aurora-neutral" };
}

export function plateClass(accent?: LogoAccent | null): string | undefined {
  if (accent?.tone === "dark") return "tpl-plate-dark";
  if (accent?.tone === "light") return "tpl-plate-light";
  return undefined;
}
