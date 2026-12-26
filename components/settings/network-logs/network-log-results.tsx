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

/** What was searched, to say it again beside the answer. */
export interface Asked {
  ip: string;
  what: string;
  from: string;
  to: string;
  /** The reader's time zone at that time. */
  zone: string;
}

/** What the results leave out, one sentence each: the page and the CSV say the same. */
export function useResultNotes(
  result: NetworkLogResult | null,
  ip: string,
): string[] {
  const t = useTranslations("settings.networkLogs");
  const f = useFormats();
  if (!result) return [];
  const about = (
    key: "incomplete" | "lost" | "trimmed" | "unseen" | "addedLater" | "unread",
  ) =>
    result[key].length
      ? [t(key, { ip, servers: f.list(result[key].map((s) => s.serverName)) })]
      : [];
  return [
    ...(result.truncated ? [t("capped")] : []),
    ...about("unread"),
    ...(["offline", "stopped", "outdated", "removed"] as const).flatMap(
      (reason) => {
        const servers = result.unreachable.filter((s) => s.reason === reason);
        return servers.length
          ? [t(reason, { servers: f.list(servers.map((s) => s.serverName)) })]
          : [];
      },
    ),
    ...about("incomplete"),
    ...about("lost"),
    ...about("trimmed"),
    ...about("unseen"),
    ...about("addedLater"),
  ];
}

export function NetworkLogResults({
  kind,
  asked,
  result,
  notes,
}: {
  kind: LogKind;
  asked: Asked;
  result: NetworkLogResult;
  notes: string[];
}) {
  const t = useTranslations("settings.networkLogs");
  const f = useFormats();
  // Only a log read whole can say that nothing is there.
  const readWhole =
    result.searched > result.unreachable.length + result.unread.length &&
    !result.truncated;
  return (
    <div className="space-y-6">
      <div className="space-y-1 text-sm text-balance text-muted-foreground">
        <p>
          {t("resultsFor", {
            what: asked.what,
            from: f.full(asked.from),
            to: f.full(asked.to),
            zone: asked.zone,
          })}
        </p>
        <p>{t(`${kind}Limit`)}</p>
      </div>
      {notes.map((note) => (
        <WarningNotice key={note} title={note} />
      ))}
      {result.matches.length === 0 && (result.searched === 0 || readWhole) && (
        <p className="text-sm text-muted-foreground">
          {result.searched === 0
            ? t(result.unreachable.length ? "noneAnswering" : "noServer", {
                ip: asked.ip,
              })
            : t("nothing")}
        </p>
      )}
      {result.matches.map((m, i) => (
        <Match key={i} kind={kind} match={m} readWhole={readWhole} />
      ))}
    </div>
  );
}

function Match({
  kind,
  match,
  readWhole,
}: {
  kind: LogKind;
  match: NetworkLogMatch;
  readWhole: boolean;
}) {
  const t = useTranslations("settings.networkLogs");
  const f = useFormats();
  const unknown = match.name === null && match.rows.length > 0;
  const team = match.teamName ?? match.teamId;
  const id = match.teamSlug ?? match.teamId;
  const facts = [
    match.address === "own" &&
      match.since &&
      (match.until
        ? t("sinceUntil", {
            since: f.full(match.since),
            until: f.full(match.until),
          })
        : t("since", { date: f.full(match.since) })),
    match.address === "shared" && t("notOwn"),
    match.address === "other" && t("notTheirs"),
    match.address === "none" && t("nobodys"),
    match.nowTeamId &&
      t(match.ownerToday ? "domainOf" : "nowOf", {
        team: match.nowTeamName ?? match.nowTeamId,
      }),
    match.ownerToday &&
      !match.nowTeamId &&
      t(match.address === "own" ? "onlyAddress" : "ownerToday"),
    unknown && t("notRecognised"),
  ].filter((fact) => typeof fact === "string");
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-semibold">
          {team ?? t("unknownTeam")}
          {match.name && (
            <span className="text-muted-foreground"> / {match.name}</span>
          )}
          {id && id !== team && (
            <span className="ms-2 font-mono text-xs font-normal text-muted-foreground">
              {id}
            </span>
          )}
        </h2>
        {facts.map((fact) => (
          <p key={fact} className="text-sm text-balance text-muted-foreground">
            {fact}
          </p>
        ))}
      </div>
      {match.rows.length > 0 ? (
        <Rows kind={kind} rows={match.rows} unknown={unknown} />
      ) : (
        readWhole && (
          <p className="text-sm text-muted-foreground">{t("noRows")}</p>
        )
      )}
    </section>
  );
}

function Rows({
  kind,
  rows,
  unknown,
}: {
  kind: LogKind;
  rows: NetworkLogRow[];
  /** No App is named for them, so each row shows what the log had instead. */
  unknown: boolean;
}) {
  const t = useTranslations("settings.networkLogs.col");
  const f = useFormats();
  const details = unknown
    ? [...DETAILS[kind], UNRECOGNISED[kind]]
    : DETAILS[kind];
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
              {details.map(({ head, value }) => (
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
              {details.map(({ head }) => (
                <TableHead key={head}>{t(head)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i}>
                <TableCell className="tabular-nums">{f.full(r.at)}</TableCell>
                <TableCell>{r.serverName}</TableCell>
                {details.map(({ head, value }) => (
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

type Head =
  | "from"
  | "leavesFrom"
  | "to"
  | "visitor"
  | "request"
  | "status"
  | "container"
  | "route";
type Detail = { head: Head; value: (r: NetworkLogRow) => string };

const join = (ip = "", port = 0) => (port ? formatHostPort(ip, port) : ip);

// One list for the table and the phone cards, so both show the same fields.
const DETAILS: Record<LogKind, Detail[]> = {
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

const UNRECOGNISED: Record<LogKind, Detail> = {
  connections: {
    head: "container",
    value: (r) => [r.container, r.network].filter(Boolean).join(" · "),
  },
  visits: { head: "route", value: (r) => r.router ?? "" },
};
