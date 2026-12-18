import type { LogoAccent } from "@/lib/templates/logo-color";
import { defaultVariant, type CatalogTemplate } from "@/lib/templates/types";

export interface StoreTemplate {
  slug: string;
  name: string;
  shortDescription: string;
  logo: string | null;
  accent: LogoAccent | null;
  variants: number;
  category: { slug: string; name: string; icon: string };
  /** The default variant's first screenshot, when the catalog has one. */
  screenshot: string | null;
}

export function toStoreTemplate(t: CatalogTemplate): StoreTemplate {
  const variant = defaultVariant(t);
  return {
    slug: t.slug,
    name: t.name,
    shortDescription: variant.shortDescription,
    logo: t.logo,
    accent: t.accent,
    variants: t.variants.length,
    category: {
      slug: variant.category.slug,
      name: variant.category.name,
      icon: variant.category.icon,
    },
    screenshot: variant.images[0] ?? null,
  };
}
