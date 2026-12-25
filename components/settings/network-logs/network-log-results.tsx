"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { WarningNotice } from "@/components/shared/warning-notice";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  NetworkLogMatch,
  NetworkLogResult,
  NetworkLogRow,
} from "@/lib/data/network-logs/search";
import { formatHostPort } from "@/lib/host-address";
import { useFormats } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import type { LogKind } from "./network-logs-panel";

/** What the results leave out, one sentence each: the page and the CSV say the same. */
export function useResultNotes(result: NetworkLogResult | null): string[] {
  const t = useTranslations("settings.networkLogs");
  const f = useFormats();
  if (!result) return [];
  const notRead = (["offline", "outdated", "removed"] as const).flatMap(
    (reason) => {
      const servers = result.unreachable.filter((s) => s.reason === reason);
      return servers.length
        ? [t(reason, { servers: f.list(servers.map((s) => s.serverName)) })]
        : [];
    },
  );
  return [
    ...(result.truncated ? [t("capped")] : []),
    ...notRead,
    ...(result.incomplete.length
      ? [
          t("incomplete", {
            servers: f.list(result.incomplete.map((s) => s.serverName)),
          }),
        ]
      : []),
  ];
}

export function NetworkLogResults({
  kind,
  ip,
  result,
  notes,
}: {
  kind: LogKind;
  ip: string;
  result: NetworkLogResult;
  notes: string[];
}) {
  const t = useTranslations("settings.networkLogs");
  return (
    <div className="space-y-6">
      {notes.map((note) => (
        <WarningNotice key={note} title={note} />
      ))}
      {result.matches.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {result.searched === 0 ? t("noServer", { ip }) : t("nothing")}
        </p>
      )}
      {result.matches.map((m) => (
        <Match key={`${m.teamId}:${m.appId}:${m.name}`} kind={kind} match={m} />
      ))}
    </div>
  );
}

function Match({ kind, match }: { kind: LogKind; match: NetworkLogMatch }) {
  const t = useTranslations("settings.networkLogs");
  const f = useFormats();
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-semibold">
          {match.teamName ?? t("unknownTeam")}
          {match.name && (
            <span className="text-muted-foreground"> / {match.name}</span>
          )}
        </h2>
        <p className="text-sm text-muted-foreground">
          {match.since
            ? t("since", { date: f.full(match.since) })
            : t("notOwn")}
        </p>
      </div>
      {match.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noRows")}</p>
      ) : (
        <Rows kind={kind} rows={match.rows} />
      )}
    </section>
  );
}

function Rows({ kind, rows }: { kind: LogKind; rows: NetworkLogRow[] }) {
  const t = useTranslations("settings.networkLogs.col");
  const f = useFormats();
  return (
    <>
      <ul className="divide-y divide-border rounded-xl border border-border sm:hidden">
        {rows.map((r, i) => (
          <li key={i} className="space-y-2 p-4 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span>{f.full(r.at)}</span>
              <span className="text-xs text-muted-foreground">
                {r.serverName}
              </span>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              {DETAILS[kind].map(({ head, value }) => (
                <React.Fragment key={head}>
                  <dt className="text-muted-foreground">{t(head)}</dt>
                  <dd className="min-w-0 font-mono break-all">{value(r)}</dd>
                </React.Fragment>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="overflow-x-auto rounded-xl border border-border max-sm:hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("time")}</TableHead>
              <TableHead>{t("server")}</TableHead>
              {DETAILS[kind].map(({ head }) => (
                <TableHead key={head}>{t(head)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i}>
                <TableCell className="tabular-nums">{f.full(r.at)}</TableCell>
                <TableCell>{r.serverName}</TableCell>
                {DETAILS[kind].map(({ head, value }) => (
                  <TableCell
                    key={head}
                    title={head === "request" ? value(r) : undefined}
                    className={cn(
                      "font-mono text-xs",
                      head === "request" && "max-w-80 truncate",
                    )}
                  >
                    {value(r)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

type Head = "from" | "leavesFrom" | "to" | "visitor" | "request" | "status";

const join = (ip = "", port = 0) => (port ? formatHostPort(ip, port) : ip);

// One list for the table and the phone cards, so both show the same fields.
const DETAILS: Record<
  LogKind,
  { head: Head; value: (r: NetworkLogRow) => string }[]
> = {
  connections: [
    { head: "from", value: (r) => join(r.sourceIp, r.sourcePort) },
    { head: "leavesFrom", value: (r) => r.egressIp ?? "" },
    {
      head: "to",
      value: (r) =>
        `${join(r.destinationIp, r.destinationPort)} ${r.protocol ?? ""}`,
    },
  ],
  visits: [
    { head: "visitor", value: (r) => r.visitorIp ?? "" },
    {
      head: "request",
      value: (r) => `${r.method ?? ""} ${r.host ?? ""}${r.path ?? ""}`,
    },
    { head: "status", value: (r) => String(r.status ?? "") },
  ],
};
