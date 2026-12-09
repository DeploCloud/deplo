import Link from "@/components/ui/link";
import {
  ArrowLeft,
  ListChecks,
  MoreHorizontal,
  Server as ServerIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { titleClass } from "@/components/shared/page-header";

// Shared with the loading state, which passes bones for the parts that are data.
export function ServerDetailHeader({
  icon,
  name,
  title,
  badges,
  action,
  ip,
  connectedFrom,
}: {
  icon: React.ReactNode;
  name: React.ReactNode;
  title?: string;
  badges: React.ReactNode;
  action: React.ReactNode;
  ip: React.ReactNode;
  /** Where its link comes from: information, never its identity (ADR-0050). */
  connectedFrom?: string | null;
}) {
  const t = useTranslations("servers");
  return (
    <div className="space-y-3">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 h-8 text-muted-foreground"
        asChild
      >
        <Link href="/settings/servers">
          <ArrowLeft className="size-4" />
          {t("list.title")}
        </Link>
      </Button>
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1
              className={`${titleClass.page} min-w-0 truncate has-[input]:overflow-visible`}
              title={title}
            >
              {name}
            </h1>
            {badges}
          </div>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            <span className="font-mono">{ip}</span>
            {connectedFrom && connectedFrom !== ip && (
              <>
                {ip ? " · " : ""}
                {t.rich("card.connectedFrom", {
                  address: connectedFrom,
                  mono: (c) => <span className="font-mono">{c}</span>,
                })}
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">{action}</div>
      </div>
    </div>
  );
}

export function ServerDetailHeaderSkeleton() {
  const t = useTranslations("servers.actions");
  return (
    <ServerDetailHeader
      icon={<ServerIcon className="size-4.5" />}
      name={<Bone>server-name</Bone>}
      badges={
        <span className="shrink-0">
          <Bone box className="rounded-full">
            <span className="size-3" />
          </Bone>
        </span>
      }
      action={
        <>
          <Button variant="outline" disabled aria-hidden>
            <ListChecks className="size-4" />
            <span className="max-sm:sr-only">{t("checkReadiness")}</span>
          </Button>
          <Button variant="outline" size="icon" disabled aria-hidden>
            <MoreHorizontal className="size-4" />
          </Button>
        </>
      }
      ip={<Bone>203.0.113.10</Bone>}
    />
  );
}
