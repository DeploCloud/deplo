"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { SettingCard } from "@/components/settings/deplo-settings-panel/setting-item";
import { Collapse } from "@/components/shared/collapse";
import { ExpandChevron } from "@/components/motion/expand-chevron";
import { gqlAction } from "@/lib/graphql-client";
import type { ActionResult } from "@/lib/result";
import { useFormats } from "@/lib/i18n/format";
import { type Audit, useLoad, isFinding, LoadError } from "./network-tab";

export type Probe = {
  target: string;
  address: string;
  port: number;
  reachable: boolean;
  expected: boolean;
};

/** Hosting only: what a customer's container on this server reaches of the server itself. */
export function HostCheck({ serverId }: { serverId: string }) {
  const t = useTranslations("servers.network");
  const f = useFormats();
  const load = React.useCallback(async (): Promise<ActionResult<Audit>> => {
    const res = await gqlAction<{ serverHostAudit: Audit }>(
      `query HostAudit($id: ID!) {
        serverHostAudit(serverId: $id) {
          checkedAt findings
          probes { target address port reachable expected }
        }
      }`,
      { id: serverId },
    );
    if (!res.ok) return res;
    if (!res.data) return { ok: true };
    return { ok: true, data: res.data.serverHostAudit };
  }, [serverId]);
  const { data, error, reload } = useLoad<Audit>(load);
  const [running, setRunning] = React.useState(false);
  const [showPassed, setShowPassed] = React.useState(false);
  const findings = data?.probes.filter(isFinding) ?? [];
  const passed = data?.probes.filter((p) => !isFinding(p)) ?? [];

  async function run() {
    setRunning(true);
    const res = await gqlAction(
      `mutation AuditHost($id: ID!) { auditServerHostReach(serverId: $id) { findings } }`,
      { id: serverId },
    );
    setRunning(false);
    if (!res.ok) toast.error(res.error);
    await reload();
  }

  return (
    <SettingCard
      title={t("checkTitle")}
      action={
        <Button
          size="sm"
          variant="outline"
          onClick={() => void run()}
          disabled={running}
        >
          {running ? (
            <Spinner className="size-4" />
          ) : (
            <RefreshCw className="size-4" />
          )}
          {t("checkAgain")}
        </Button>
      }
    >
      <p className="p-4 text-sm text-balance text-muted-foreground sm:px-5">
        {!data
          ? t("checkDescription")
          : !data.checkedAt
            ? t("notChecked")
            : data.findings > 0
              ? t("findings", {
                  count: data.findings,
                  when: f.timeAgo(data.checkedAt),
                })
              : t("noFindings", { when: f.timeAgo(data.checkedAt) })}
      </p>
      {error && !data && <LoadError error={error} retry={reload} />}
      {findings.map((p, i) => (
        <ProbeRow key={i} probe={p} />
      ))}
      {passed.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowPassed((o) => !o)}
            aria-expanded={showPassed}
            className="flex w-full cursor-pointer items-center justify-between gap-3 p-4 text-start text-sm text-muted-foreground hover:text-foreground sm:px-5"
          >
            {t("passed", { count: passed.length })}
            <ExpandChevron open={showPassed} down className="size-4 shrink-0" />
          </button>
          <Collapse
            open={showPassed}
            className="divide-y divide-border border-t border-border"
          >
            {passed.map((p, i) => (
              <ProbeRow key={i} probe={p} />
            ))}
          </Collapse>
        </div>
      )}
    </SettingCard>
  );
}

function ProbeRow({ probe: p }: { probe: Probe }) {
  const t = useTranslations("servers.network");
  return (
    <div className="flex items-center justify-between gap-3 p-4 text-sm sm:px-5">
      <div className="min-w-0">
        <div className="truncate">{p.target}</div>
        <div className="truncate font-mono text-xs text-muted-foreground">
          {p.port ? `${p.address}:${p.port}` : p.address}
        </div>
      </div>
      <Badge
        variant={isFinding(p) ? "destructive" : "muted"}
        className="shrink-0"
      >
        {p.reachable ? t("reachable") : t("closed")}
      </Badge>
    </div>
  );
}
