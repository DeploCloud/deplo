import Link from "@/components/ui/link";
import { useTranslations } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { TemplateSearchLink } from "@/components/templates/template-search";
import { toStoreTemplate } from "@/components/templates/store-template";
import { getStorefront, listCatalog } from "@/lib/templates/catalog";
import { templatesHref, type OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

export async function TopBar({
  placement,
}: {
  placement: OverviewPlacement | null;
}) {
  const locale = await getLocale();
  const [t, catalog, storefront] = await Promise.all([
    getTranslations("templates"),
    listCatalog(locale).catch(() => []),
    getStorefront(locale),
  ]);
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <Link
        href={templatesHref(placement)}
        className="inline-flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t("title")}
      </Link>
      <TemplateSearchLink
        templates={catalog.map(toStoreTemplate)}
        popular={storefront.constellation.searches}
        placement={placement}
        className="w-full sm:w-72"
      />
    </div>
  );
}

export function DeployButton({
  canDeploy,
  href,
  className,
}: {
  canDeploy: boolean;
  href: string;
  className?: string;
}) {
  const t = useTranslations("templates");
  const tc = useTranslations("app.capability");
  const tp = useTranslations("permissions.caps");
  if (canDeploy)
    return (
      <Button asChild className={cn("shrink-0 sm:min-w-32", className)}>
        <Link href={href}>
          {t("deploy")}
          <ArrowUpRight className="size-4" />
        </Link>
      </Button>
    );
  return (
    <SimpleTooltip
      content={tc("needs", { permission: tp("create_apps.label") })}
    >
      <span tabIndex={0} className="shrink-0">
        <Button
          disabled
          className={cn("w-full sm:w-auto sm:min-w-32", className)}
        >
          {t("deploy")}
          <ArrowUpRight className="size-4" />
        </Button>
      </span>
    </SimpleTooltip>
  );
}

/** One cell of the strip under the header: a small label over the fact. */
export function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="max-w-56 min-w-0 shrink-0 px-5 first:ps-0 md:max-w-none md:flex-1 md:px-6">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 flex min-w-0 items-center gap-1.5 text-sm font-semibold [&>span]:truncate">
        {children}
      </dd>
    </div>
  );
}

/** A label and its value on one line, the way the Information card lists them. */
export function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-3 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-end">{children}</dd>
    </div>
  );
}
