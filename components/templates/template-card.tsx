import Link from "@/components/ui/link";
import { cn } from "@/lib/utils";
import { CategoryIcon } from "@/components/templates/category-icon";
import { LogoGlow, LogoTile } from "@/components/templates/logo-tile";
import { auroraProps } from "@/components/templates/veil";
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

/** A tall card in the template's own colours: its logo glowing over an aurora, the pitch below. */
export function TemplateCard({
  template,
  href,
  className,
}: {
  template: StoreTemplate;
  href: string;
  className?: string;
}) {
  const aurora = auroraProps(template.accent);
  return (
    <Link
      href={href}
      style={aurora.style}
      className={cn(
        "relative isolate flex h-72 flex-col overflow-hidden rounded-3xl border border-border p-5 transition-colors",
        "hover:border-foreground/25 focus-visible:border-foreground/25",
        aurora.className,
        className,
      )}
    >
      <LogoGlow src={template.logo} className="-end-10 -top-12 size-52" />
      <LogoTile
        src={template.logo}
        accent={template.accent}
        size={64}
        logoSize={44}
        className="rounded-2xl"
        glass
      />
      <div className="mt-auto min-w-0">
        <p className="flex items-center gap-1.5 text-xs text-foreground/70">
          <CategoryIcon
            icon={template.category.icon}
            className="size-3.5 shrink-0"
          />
          <span className="truncate">{template.category.name}</span>
        </p>
        <h3 className="mt-1 truncate text-lg font-semibold tracking-tight">
          {template.name}
        </h3>
        <p className="mt-1 line-clamp-3 h-[3lh] text-sm leading-snug text-balance text-foreground/75">
          {template.shortDescription}
        </p>
      </div>
    </Link>
  );
}
