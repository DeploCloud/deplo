import { useTranslations } from "next-intl";
import { CircleCheck, TriangleAlert } from "lucide-react";
import Link from "@/components/ui/link";
import { StatusBadge } from "@/components/shared/status-badge";
import type { DomainStatus } from "@/lib/types/domain";
import { cn } from "@/lib/utils";
import { domainServes } from "./deployment-details";

export type DeploymentDomain = {
  host: string;
  url: string;
  status: DomainStatus | null;
};

export function DomainAlert({ status }: { status: DomainStatus | null }) {
  return (
    <TriangleAlert
      className={cn(
        "size-4 shrink-0",
        status === "pending" ? "text-[var(--warning)]" : "text-destructive",
      )}
    />
  );
}

export function DeploymentDomainsMeta({
  domains,
}: {
  domains: DeploymentDomain[];
}) {
  const t = useTranslations("deployments.details");
  const broken = domains.filter((d) => !domainServes(d.status));
  if (broken.length === 0)
    return (
      <>
        <span className="text-muted-foreground">
          {t("domainCount", { count: domains.length })}
        </span>
        <CircleCheck className="size-5 shrink-0 fill-[var(--info)] text-background" />
      </>
    );
  const worst = broken.find((d) => d.status !== "pending") ?? broken[0]!;
  return (
    <>
      <span className="text-muted-foreground">
        {t("needAttention", { count: broken.length })}
      </span>
      <DomainAlert status={worst.status} />
    </>
  );
}

export function DeploymentDomainList({
  slug,
  domains,
  manageHref,
}: {
  slug: string;
  domains: DeploymentDomain[];
  manageHref: string;
}) {
  const t = useTranslations("deployments.details");
  return (
    <ul className="divide-y divide-border">
      {domains.map((x) => {
        const ok = domainServes(x.status);
        const hint =
          x.status === "pending" || x.status === "misconfigured"
            ? t(`domainHint.${x.status}`)
            : null;
        return (
          <li
            key={x.host}
            className="flex items-center gap-2 px-5 py-3 text-sm"
          >
            {ok ? (
              <CircleCheck className="size-4 shrink-0 fill-[var(--success)] text-background" />
            ) : (
              <DomainAlert status={x.status} />
            )}
            <a
              href={x.url}
              target="_blank"
              rel="noopener noreferrer"
              className="truncate font-medium hover:underline"
            >
              {x.host}
            </a>
            {!ok && hint && (
              <span className="hidden truncate text-muted-foreground sm:inline">
                {hint}
              </span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-3">
              {!ok && x.status && <StatusBadge status={x.status} />}
              <Link
                href={`/apps/${slug}${manageHref}`}
                className="text-muted-foreground hover:text-foreground"
              >
                {t("manage")}
              </Link>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
