"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { RefreshCw } from "lucide-react";
import { gqlAction } from "@/lib/graphql-client";
import type { DomainDnsHints } from "@/lib/data/domains/dns-check";
import { dnsRecordsFor } from "@/lib/host-address";
import { useAppCan } from "@/components/apps/app-capabilities";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { Countdown, useNow } from "@/components/shared/live-state";
import { poll } from "@/components/shared/use-poll";
import { checkDomains } from "./check-domains";
import { DomainNoticeContent } from "./domain-notice-content";
import { Spinner } from "@/components/ui/spinner";

// Often while the record is likely being typed, then now and then.
const CHECK_FAST_MS = 5_000;
const CHECK_FAST_FOR_MS = 2 * 60_000;
const CHECK_SLOW_MS = 30_000;
// Resolvers forget a record within its TTL: Cloudflare's proxied ones live 5 minutes.
const CACHES_FORGET_MS = 5 * 60_000;

export interface UnsettledDomain {
  id: string;
  name: string;
  status: string;
  recordSwitchedAt?: string | null;
}

const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">
    {children}
  </code>
);

// Without `hints`, the address known before the DNS was read.
function PointHere({
  serverIp,
  hints,
}: {
  serverIp?: string | null;
  hints?: Promise<DomainDnsHints>;
}) {
  const t = useTranslations("domains.dnsCheck");
  const records = dnsRecordsFor(serverIp, hints && React.use(hints).serverIpv6);
  return (
    <p className="text-muted-foreground">
      {records.length > 0
        ? t.rich("pointHereRecords", {
            records: () =>
              records.map((r, i) => (
                <React.Fragment key={r.type}>
                  {i > 0 ? ", " : null}
                  {r.type} → <Code>{r.value}</Code>
                </React.Fragment>
              )),
          })
        : t("pointHere")}
    </p>
  );
}

export function DomainDnsAutoCheck({
  domains,
  serverIp,
  hints,
  action,
}: {
  domains: UnsettledDomain[];
  serverIp?: string | null;
  hints: Promise<DomainDnsHints>;
  action?: React.ReactNode;
}) {
  const t = useTranslations("domains.dnsCheck");
  const now = useNow(domains.some((d) => d.recordSwitchedAt));
  const switched = domains.filter(
    (d) =>
      d.recordSwitchedAt &&
      now - Date.parse(d.recordSwitchedAt) < CACHES_FORGET_MS,
  );
  const router = useRouter();
  const canVerify = useAppCan("manage_domains");
  const [checking, setChecking] = React.useState(false);
  const [disabled, setDisabled] = React.useState(!canVerify);

  const domainsRef = React.useRef(domains);
  React.useEffect(() => {
    domainsRef.current = domains;
  }, [domains]);

  const ids = domains.map((d) => d.id).join();
  React.useEffect(() => {
    if (!canVerify) return;
    let failingSince: number | null = null;

    async function checkAll(signal: AbortSignal) {
      setChecking(true);
      const { changed, allFailed } = await checkDomains(
        domainsRef.current,
        async (d) => {
          const res = await gqlAction<{
            verifyDomain: { id: string; status: string };
          }>(
            /* GraphQL */ `
              mutation ($id: ID!) {
                verifyDomain(id: $id) {
                  id
                  status
                }
              }
            `,
            { id: d.id },
            undefined,
            { signal },
          );
          return res.ok ? (res.data?.verifyDomain.status ?? d.status) : null;
        },
        (d, status) => {
          if (status === "valid")
            toast.success(t("verified", { name: d.name }));
          else if (status === "cloudflare")
            toast.warning(t("proxied", { name: d.name }));
        },
        signal,
      );
      setChecking(false);
      if (signal.aborted) return;
      if (allFailed) {
        failingSince ??= Date.now();
        if (Date.now() - failingSince >= CHECK_SLOW_MS) {
          setDisabled(true);
          return false;
        }
      } else {
        failingSince = null;
      }
      if (changed) router.refresh();
    }

    const p = poll(checkAll, CHECK_FAST_MS, () => {});
    const slow = setTimeout(() => p.setEvery(CHECK_SLOW_MS), CHECK_FAST_FOR_MS);
    return () => {
      clearTimeout(slow);
      p.stop();
    };
    // Another domain starts the quick checks again.
  }, [router, canVerify, t, ids]);

  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm">
      <Spinner
        icon={RefreshCw}
        spinning={checking}
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <DomainNoticeContent action={action}>
        <p className="font-medium">
          {disabled ? t("waiting") : t("waitingAuto")}
        </p>
        <AnimatedHeight scroll={false}>
          <React.Suspense fallback={<PointHere serverIp={serverIp} />}>
            <PointHere serverIp={serverIp} hints={hints} />
          </React.Suspense>
        </AnimatedHeight>
        {switched.map((d) => (
          <div key={d.id} className="mt-2">
            <Countdown
              until={Date.parse(d.recordSwitchedAt!) + CACHES_FORGET_MS}
              total={CACHES_FORGET_MS}
              label={t("cachesForget", { name: d.name })}
            />
          </div>
        ))}
        <p className="text-xs text-muted-foreground">
          {disabled
            ? canVerify
              ? t("hitVerify")
              : t("onItsOwn")
            : t("automatic")}
        </p>
      </DomainNoticeContent>
    </div>
  );
}
