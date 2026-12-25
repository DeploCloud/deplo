"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Download, Search } from "lucide-react";

import { PageHeader } from "@/components/shared/page-header";
import { useHydrated } from "@/components/shared/use-hydrated";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FieldLabel } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Tabs,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import type { NetworkLogDays } from "@/lib/data/hosting/server-setup";
import type { NetworkLogResult } from "@/lib/data/network-logs/search";
import { gqlAction } from "@/lib/graphql-client";
import { networkLogsCsv, type LogField } from "./csv";
import { NetworkLogResults, useResultNotes } from "./network-log-results";

export type LogKind = "connections" | "visits";

const FIELDS: Record<LogKind, LogField[]> = {
  connections: [
    "at",
    "serverName",
    "protocol",
    "sourceIp",
    "sourcePort",
    "egressIp",
    "destinationIp",
    "destinationPort",
  ],
  visits: [
    "at",
    "serverName",
    "visitorIp",
    "method",
    "host",
    "path",
    "status",
    "bytes",
    "durationMs",
  ],
};
const WINDOWS = [5, 15, 60, 360, 1440];

// datetime-local wants local wall time, without seconds or zone.
const localInput = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);

export function NetworkLogsPanel({ days }: { days?: NetworkLogDays }) {
  const t = useTranslations("settings.networkLogs");
  const hydrated = useHydrated();
  const [now] = React.useState(() => new Date());
  const [kind, setKind] = React.useState<LogKind>("connections");
  const [ip, setIp] = React.useState("");
  const [port, setPort] = React.useState("");
  const [host, setHost] = React.useState("");
  const [visitor, setVisitor] = React.useState("");
  const [picked, setPicked] = React.useState<string | null>(null);
  const [minutes, setMinutes] = React.useState("15");
  const [answer, setAnswer] = React.useState<{
    kind: LogKind;
    ip: string;
    result: NetworkLogResult;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const at = picked ?? (hydrated ? localInput(now) : "");
  const visits = kind === "visits";
  const needsMore = visits && !host.trim() && !visitor.trim();
  const shown = answer?.kind === kind ? answer : null;
  const notes = useResultNotes(shown?.result ?? null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    const res = await gqlAction<{ searchNetworkLogs: NetworkLogResult }>(
      /* GraphQL */ `
        query SearchNetworkLogs(
          $ip: String!
          $at: String!
          $windowMinutes: Int!
          $port: Int
          $host: String
          $visitor: String
        ) {
          searchNetworkLogs(
            ip: $ip
            at: $at
            windowMinutes: $windowMinutes
            port: $port
            host: $host
            visitor: $visitor
          ) {
            searched
            truncated
            incomplete { serverId serverName }
            unreachable { serverId serverName reason }
            matches {
              teamId teamName appId name since
              rows { ${FIELDS[kind].join(" ")} }
            }
          }
        }
      `,
      {
        ip: ip.trim(),
        at: new Date(at).toISOString(),
        windowMinutes: Number(minutes),
        ...(visits
          ? { host: host.trim() || null, visitor: visitor.trim() || null }
          : { port: port ? Number(port) : null }),
      },
    );
    setPending(false);
    setError(res.ok ? null : res.error);
    setAnswer(
      res.ok && res.data
        ? { kind, ip: ip.trim(), result: res.data.searchNetworkLogs }
        : null,
    );
  }

  function download() {
    if (!shown) return;
    const url = URL.createObjectURL(
      new Blob([networkLogsCsv(FIELDS[kind], shown.result.matches, notes)], {
        type: "text/csv",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${kind}-${shown.ip.replaceAll(":", "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} description={t("description")} />
      <Tabs
        value={kind}
        onValueChange={(v) => {
          setKind(v as LogKind);
          setAnswer(null);
          setError(null);
        }}
      >
        <UnderlineTabsList>
          <UnderlineTabsTrigger value="connections">
            {t("connections")}
          </UnderlineTabsTrigger>
          <UnderlineTabsTrigger value="visits">
            {t("visits")}
          </UnderlineTabsTrigger>
        </UnderlineTabsList>
      </Tabs>

      <Card className="p-4 sm:p-5">
        <form
          onSubmit={search}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="space-y-2">
            <FieldLabel htmlFor="nl-ip" info={t("ipInfo")}>
              {t("ipLabel")}
            </FieldLabel>
            <Input
              id="nl-ip"
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              placeholder="203.0.113.7"
              required
            />
          </div>
          {visits ? (
            <>
              <div className="space-y-2">
                <FieldLabel htmlFor="nl-host">{t("hostLabel")}</FieldLabel>
                <Input
                  id="nl-host"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder={t("hostPlaceholder")}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="nl-visitor">
                  {t("visitorLabel")}
                </FieldLabel>
                <Input
                  id="nl-visitor"
                  value={visitor}
                  onChange={(e) => setVisitor(e.target.value)}
                  placeholder="198.51.100.7"
                />
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <FieldLabel htmlFor="nl-port">{t("portLabel")}</FieldLabel>
              <Input
                id="nl-port"
                inputMode="numeric"
                value={port}
                onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))}
                placeholder="25"
              />
            </div>
          )}
          <div className="space-y-2">
            <FieldLabel
              htmlFor="nl-at"
              info={
                hydrated
                  ? t("zone", {
                      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    })
                  : undefined
              }
            >
              {t("timeLabel")}
            </FieldLabel>
            <Input
              id="nl-at"
              type="datetime-local"
              value={at}
              onChange={(e) => setPicked(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <FieldLabel htmlFor="nl-window">{t("windowLabel")}</FieldLabel>
            <Select value={minutes} onValueChange={setMinutes}>
              <SelectTrigger id="nl-window">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WINDOWS.map((m) => (
                  <SelectItem key={m} value={String(m)}>
                    {m < 60
                      ? t("minutes", { count: m })
                      : t("hours", { count: m / 60 })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit" disabled={pending || !ip || !at || needsMore}>
              {pending ? (
                <Spinner className="size-4" />
              ) : (
                <Search className="size-4" />
              )}
              {t("search")}
            </Button>
            {shown && shown.result.matches.length > 0 && (
              <Button type="button" variant="outline" onClick={download}>
                <Download className="size-4" />
                {t("download")}
              </Button>
            )}
            <span className="text-xs text-balance text-muted-foreground">
              {needsMore
                ? t("visitsNeed")
                : [
                    days &&
                      (visits
                        ? t("keptVisits", { days: days.access })
                        : t("keptConnections", { days: days.connections })),
                    t("recorded"),
                  ]
                    .filter(Boolean)
                    .join(" ")}
            </span>
          </div>
        </form>
      </Card>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {shown && (
        <NetworkLogResults
          kind={shown.kind}
          ip={shown.ip}
          result={shown.result}
          notes={notes}
        />
      )}
    </div>
  );
}
