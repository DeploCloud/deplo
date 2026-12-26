"use client";

import { ChevronLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useFullBleedRoute } from "@/components/layout/shell-frame";
import { useFlatPathname } from "@/lib/nav";
import { ALL_CAPABILITIES } from "@/lib/types/identity";
import type { AppNavState } from "@/components/apps/app-nav-store";
import { cn } from "@/lib/utils";
import { Card, NavRow } from "./mobile-rows";
import { backOutOf } from "./navigation-history";
import { useNavSections } from "./use-nav-sections";
import { Spinner } from "@/components/ui/spinner";

// Below md an App or a database is a drill-down: its root lists the sections under its content, each section leads back.
export interface MobileDetail {
  root: string;
  name: string;
  parent: { href: string; label: string };
  nav?: AppNavState;
  // What a database's sections are filtered by; an App carries its own in `nav`.
  capabilities?: string[];
}

export function DetailFrame({
  header,
  sidecars,
  locked = false,
  notice,
  mobile,
  busy = false,
  children,
}: {
  header: React.ReactNode;
  sidecars?: React.ReactNode;
  locked?: boolean;
  /** Said above the content on every page, like a suspended App's state. */
  notice?: React.ReactNode;
  mobile: MobileDetail;
  busy?: boolean;
  children: React.ReactNode;
}) {
  const full = useFullBleedRoute();
  const pathname = useFlatPathname();
  const atRoot = pathname === mobile.root;
  const back = <MobileBack detail={mobile} atRoot={atRoot} />;

  if (full) {
    return (
      <div
        aria-busy={busy || undefined}
        className="flex min-h-0 w-full flex-1 flex-col"
      >
        {sidecars}
        <div className="px-4 md:hidden">{back}</div>
        {notice && <div className="px-4 pb-3 md:px-6">{notice}</div>}
        {locked ? (
          <div inert className="flex min-h-0 flex-1 flex-col opacity-70">
            {children}
          </div>
        ) : (
          children
        )}
      </div>
    );
  }

  return (
    <div
      aria-busy={busy || undefined}
      className="mx-auto w-full max-w-6xl space-y-6"
    >
      {sidecars}
      <div className="-mt-3 mb-1 md:hidden">{back}</div>
      {locked && <MigrationNotice />}
      {notice}
      <div
        inert={locked || undefined}
        className={cn("space-y-6", locked && "opacity-70")}
      >
        <div className={cn(!atRoot && "max-md:hidden")}>{header}</div>
        {children}
        {atRoot && <MobileSections mobile={mobile} busy={busy} />}
      </div>
    </div>
  );
}

function MobileBack({
  detail,
  atRoot,
}: {
  detail: MobileDetail;
  atRoot: boolean;
}) {
  const to = atRoot ? detail.parent : { href: detail.root, label: detail.name };
  return (
    <Link
      href={to.href}
      onClick={(e) => {
        if (atRoot && backOutOf(detail.root) !== "none") e.preventDefault();
      }}
      className="-ml-2 inline-flex h-11 max-w-full cursor-pointer items-center gap-0.5 text-base"
    >
      <ChevronLeft className="size-6 shrink-0 text-muted-foreground" />
      <span className="truncate">{to.label}</span>
    </Link>
  );
}

function MobileSections({
  mobile: { root, nav, capabilities = [] },
  busy,
}: {
  mobile: MobileDetail;
  busy: boolean;
}) {
  // Still loading, nothing names the member's Capabilities yet: draw the full menu.
  const { sections } = useNavSections(
    busy ? ALL_CAPABILITIES : capabilities,
    false,
    nav,
  );
  const items = sections
    .filter((s) => !s.backLink)
    .flatMap((s) => s.items)
    .filter((i) => i.href !== root);
  if (items.length === 0) return null;
  return (
    <Card className="md:hidden">
      {items.map((i) => (
        <NavRow key={i.href} item={i} />
      ))}
    </Card>
  );
}

function MigrationNotice() {
  const t = useTranslations("shell.migrationNotice");
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
      <Spinner className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div>
        <p className="font-medium">{t("title")}</p>
        <p className="mt-1 text-muted-foreground">{t("description")}</p>
      </div>
    </div>
  );
}
