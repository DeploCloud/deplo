"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CopyButton } from "@/components/shared/copy-button";
import type { DomainDnsHints } from "@/lib/data/domains/dns-check";
import { dnsRecordsFor } from "@/lib/host-address";
import type { Domain } from "@/lib/types/domain";

function AddressChip({ value }: { value: string }) {
  return (
    <>
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
        {value}
      </code>
      <CopyButton value={value} className="size-6" />
    </>
  );
}

/** Which record to fix or add for a domain that is not here yet. Without `hints`, what is known before its DNS was read. */
export function DnsRecordHint({
  domain,
  serverIp,
  hints,
}: {
  domain: Pick<Domain, "id" | "name" | "status">;
  serverIp?: string | null;
  hints?: Promise<DomainDnsHints>;
}) {
  const t = useTranslations("domains.row");
  const read = hints && React.use(hints);
  const stray = read?.strays[domain.id];
  const records = dnsRecordsFor(serverIp, read?.serverIpv6);
  const strayTarget = records.find((r) => r.type === stray?.type)?.value;
  const b = (c: React.ReactNode) => (
    <span className="font-medium text-foreground">{c}</span>
  );
  const mono = (c: React.ReactNode) => (
    <span className="font-mono text-foreground">{c}</span>
  );

  if (stray)
    return (
      <>
        <span>
          {t.rich("stray", {
            type: stray.type,
            address: stray.address,
            b,
            mono,
          })}{" "}
          {strayTarget ? t("strayPointAt") : t("strayRemove")}
        </span>
        {strayTarget && (
          <>
            <AddressChip value={strayTarget} />
            <span>{t("strayOrRemove")}</span>
          </>
        )}
      </>
    );

  const problem =
    domain.status === "pending" ? t("notResolving") : t("notPointing");
  if (records.length === 0)
    return (
      <span>
        {problem} {t.rich("pointA", { b })}
      </span>
    );
  return (
    <>
      <span>
        {problem}{" "}
        {t.rich("addRecord", {
          type: records[0].type,
          name: domain.name,
          b,
          mono,
        })}
      </span>
      <AddressChip value={records[0].value} />
      {records[1] && (
        <>
          <span>{t.rich("andRecord", { type: records[1].type, b })}</span>
          <AddressChip value={records[1].value} />
        </>
      )}
      <span>{t("theServer")}</span>
    </>
  );
}
