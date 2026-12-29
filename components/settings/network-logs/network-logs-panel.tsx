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
import {
  NetworkLogResults,
  useResultNotes,
  type Asked,
} from "./network-log-results";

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
    "container",
    "network",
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
    "router",
  ],
};
const WINDOWS = [1, 5, 15, 60, 360, 1440];

// datetime-local wants local wall time, without seconds or zone.
const localInput = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);

/** The reader's zone, with its offset at that time: an hour that comes twice in autumn is told apart. */
function zoneAt(d: Date): string {
  const format = new Intl.DateTimeFormat("en", { timeZoneName: "shortOffset" });
  const offset = format
    .formatToParts(d)
    .find((p) => p.type === "timeZoneName")?.value;
  return `${format.resolvedOptions().timeZone} (${offset})`;
}

export function NetworkLogsPanel({ days }: { days?: NetworkLogDays }) {
  const t = useTranslations("settings.networkLogs");
  const hydrated = useHydrated();
  const [now] = React.useState(() => new Date());
  const [kind, setKind] = React.useState<LogKind>("connections");
  const [ip, setIp] = React.useState("");
  const [port, setPort] = React.useState("");
  const [destination, setDestination] = React.useState("");
  const [host, setHost] = React.useState("");
  const [visitor, setVisitor] = React.useState("");
  const [picked, setPicked] = React.useState<string | null>(null);
  const [minutes, setMinutes] = React.useState("15");
  const [answer, setAnswer] = React.useState<{
    kind: LogKind;
    asked: Asked;
    result: NetworkLogResult;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const at = picked ?? (hydrated ? localInput(now) : "");
  const visits = kind === "visits";
  const needsMore = visits && !host.trim() && !visitor.trim();
  const shown = answer?.kind === kind ? answer : null;
  const notes = useResultNotes(shown?.result ?? null, shown?.asked.ip ?? "");
  const time = at ? new Date(at) : null;

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    const when = new Date(at);
    const span = Number(minutes) * 60_000;
    const extra = visits
      ? [host.trim(), visitor.trim()]
      : [destination.trim(), port];
    const asked: Asked = {
      ip: ip.trim(),
      what: [ip.trim(), ...extra].filter(Boolean).join(" · "),
      from: new Date(when.getTime() - span).toISOString(),
      to: new Date(when.getTime() + span).toISOString(),
      zone: zoneAt(when),
    };
    const res = await gqlAction<{ searchNetworkLogs: NetworkLogResult }>(
      /* GraphQL */ `
        query SearchNetworkLogs(
          $ip: String!
          $at: String!
          $windowMinutes: Int!
          $port: Int
          $destination: String
          $host: String
          $visitor: String
        ) {
          searchNetworkLogs(
            ip: $ip
            at: $at
            windowMinutes: $windowMinutes
            port: $port
            destination: $destination
            host: $host
            visitor: $visitor
          ) {
            searched
            truncated
            incomplete { serverId serverName }
            lost { serverId serverName }
            trimmed { serverId serverName }
            unseen { serverId serverName }
            addedLater { serverId serverName }
            unread { serverId serverName }
            unreachable { serverId serverName reason }
            matches {
              teamId teamName teamSlug nowTeamId nowTeamName appId name
              ownerToday address since until
              rows { ${FIELDS[kind].join(" ")} }
            }
          }
        }
      `,
      {
        ip: asked.ip,
        at: when.toISOString(),
        windowMinutes: Number(minutes),
        ...(visits
          ? { host: host.trim() || null, visitor: visitor.trim() || null }
          : {
              port: port ? Number(port) : null,
              destination: destination.trim() || null,
            }),
      },
    );
    setPending(false);
    setError(res.ok ? null : res.error);
    setAnswer(
      res.ok && res.data
        ? { kind, asked, result: res.data.searchNetworkLogs }
        : null,
    );
  }

  function download() {
    if (!shown) return;
    const { what, from, to } = shown.asked;
    const csv = networkLogsCsv(
      FIELDS[kind],
      shown.result.matches,
      [
        t("csvSearched", { what, from, to, now: new Date().toISOString() }),
        ...notes,
        t(`${kind}Limit`),
      ],
      t("csvGuard"),
    );
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${kind}-${shown.asked.ip.replaceAll(":", "-")}.csv`;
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
            <>
              <div className="space-y-2">
                <FieldLabel htmlFor="nl-port" info={t("portInfo")}>
                  {t("portLabel")}
                </FieldLabel>
                <Input
                  id="nl-port"
                  inputMode="numeric"
                  value={port}
                  onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))}
                  placeholder="25"
                />
              </div>
              <div className="space-y-2">
                <FieldLabel
                  htmlFor="nl-destination"
                  info={t("destinationInfo")}
                >
                  {t("destinationLabel")}
                </FieldLabel>
                <Input
                  id="nl-destination"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  placeholder="198.51.100.9"
                />
              </div>
            </>
          )}
          <div className="space-y-2">
            <FieldLabel htmlFor="nl-at">{t("timeLabel")}</FieldLabel>
            <Input
              id="nl-at"
              type="datetime-local"
              value={at}
              onChange={(e) => setPicked(e.target.value)}
              aria-describedby="nl-zone"
              required
            />
            <p id="nl-zone" className="min-h-4 text-xs text-muted-foreground">
              {hydrated && time && !Number.isNaN(time.getTime())
                ? t("zone", { zone: zoneAt(time) })
                : null}
            </p>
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
          asked={shown.asked}
          result={shown.result}
          notes={notes}
        />
      )}
    </div>
  );
}
