"use client";

import * as React from "react";
import {
  CheckCircle2,
  Hand,
  PauseCircle,
  RotateCcw,
  SkipForward,
  TriangleAlert,
} from "lucide-react";
import {
  useFormatter,
  useTranslations,
  type createTranslator,
} from "next-intl";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DocsLink } from "@/components/ui/docs-link";
import { TextLine } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { gqlAction } from "@/lib/graphql-client";
import { zoneParts } from "@/lib/crons/cron-tz";
import type { UpdateLogEntry } from "@/lib/data/updates/log";
import { NoUpdatesArt } from "@/components/art/settings";
import type { Messages } from "@/lib/i18n/catalog";
import type { Formatter } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

type LogWords = ReturnType<
  typeof createTranslator<Messages, "platform.updateLog">
>;

const QUERY = /* GraphQL */ `
  query DeploUpdateLog {
    deploUpdateLog {
      id
      trigger
      outcome
      fromVersion
      toVersion
      actor
      reason
      at
      finishedAt
    }
  }
`;

export function updateLogActor(t: LogWords, e: UpdateLogEntry): string {
  if (e.actor) return e.actor;
  if (e.trigger === "automatic") return t("by.automatic");
  if (e.trigger === "host") return t("by.installer");
  return t("by.button");
}

const ICON: Record<UpdateLogEntry["outcome"], React.ReactNode> = {
  running: <Spinner className="size-4 text-muted-foreground" />,
  updated: <CheckCircle2 className="size-4 text-success" />,
  rolled_back: <RotateCcw className="size-4 text-warning" />,
  failed: <TriangleAlert className="size-4 text-destructive" />,
  skipped: <SkipForward className="size-4 text-muted-foreground" />,
  postponed: <PauseCircle className="size-4 text-muted-foreground" />,
  held: <Hand className="size-4 text-warning" />,
};

/** "v1.0.0-rc.8 (dev b55f0d1)" is "dev b55f0d1": the commit already says which build it is. */
const shortBuild = (v: string) => /\((dev [0-9a-f]+)\)$/.exec(v)?.[1] ?? v;

export function entrySentence(t: LogWords, e: UpdateLogEntry): string {
  const version = shortBuild(e.toVersion);
  switch (e.outcome) {
    case "running":
      return t("outcome.running", { version });
    case "updated":
      return t("outcome.updated", { version });
    case "rolled_back":
      return t("outcome.rolledBack", { version });
    case "failed":
      return t("outcome.failed", { version });
    case "skipped":
      return t("outcome.skipped", { version });
    case "postponed":
      return t("outcome.postponed", { version });
    case "held":
      return t("outcome.held", { version });
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "Today" and "03:01", "Nov 2" and "02:01": on the automatic updates' own clock. */
export function logWhen(
  t: LogWords,
  format: Formatter,
  at: string,
  tz: string,
  now = new Date(),
): { day: string; time: string } {
  const d = new Date(at);
  const p = zoneParts(d, tz);
  const n = zoneParts(now, tz);
  const ago = Math.round(
    (Date.UTC(n.y, n.m - 1, n.d) - Date.UTC(p.y, p.m - 1, p.d)) / 86_400_000,
  );
  const day =
    ago === 0
      ? t("today")
      : ago === 1
        ? t("yesterday")
        : format.dateTime(d, {
            timeZone: tz,
            day: "numeric",
            month: "short",
            ...(p.y === n.y ? {} : { year: "numeric" }),
          });
  return { day, time: `${pad(p.H)}:${pad(p.M)}` };
}

export function UpdateLogDialog({
  open,
  onOpenChange,
  timezone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  timezone: string | null;
}) {
  const t = useTranslations("platform.updateLog");
  const [entries, setEntries] = React.useState<UpdateLogEntry[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    void gqlAction<{ deploUpdateLog: UpdateLogEntry[] }, UpdateLogEntry[]>(
      QUERY,
      undefined,
      (d) => d.deploUpdateLog,
    ).then((res) => {
      if (!live) return;
      setError(res.ok ? null : res.error);
      if (res.ok) setEntries(res.data ?? []);
    });
    return () => {
      live = false;
    };
  }, [open]);

  const tz = timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              product: "Deplo",
              tz,
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="upgrade.log" />
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="flex items-center gap-2 text-sm">
            <TriangleAlert className="size-4 shrink-0 text-warning" />
            {error}
          </p>
        ) : entries === null ? (
          <div role="status" aria-busy aria-label={t("loading")}>
            <TextLine className="w-72" />
            <TextLine className="mt-3 w-56" />
            <TextLine className="mt-3 w-64" />
          </div>
        ) : entries.length === 0 ? (
          <EmptyState
            graphic={<NoUpdatesArt />}
            title={t("empty")}
            description={t("emptyBody", { product: "Deplo" })}
          />
        ) : (
          <LogEntries entries={entries} tz={tz} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function LogEntries({
  entries,
  tz,
}: {
  entries: UpdateLogEntry[];
  tz: string;
}) {
  const t = useTranslations("platform.updateLog");
  const format = useFormatter();
  const now = new Date();
  const days = new Map<string, { entry: UpdateLogEntry; time: string }[]>();
  for (const entry of entries) {
    const { day, time } = logWhen(t, format, entry.at, tz, now);
    days.set(day, [...(days.get(day) ?? []), { entry, time }]);
  }
  return (
    <div className="space-y-5">
      {[...days].map(([day, rows]) => (
        <section key={day}>
          <h3 className="mb-2 text-sm font-medium text-muted-foreground">
            {day}
          </h3>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {rows.map(({ entry: e, time }) => (
              <li key={e.id} className="flex gap-3 px-4 py-3 text-sm">
                <span className="mt-0.5 shrink-0">{ICON[e.outcome]}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">
                    {entrySentence(t, e)}
                  </p>
                  <p className="text-muted-foreground">
                    {t("from", { version: shortBuild(e.fromVersion) })}
                  </p>
                  {e.reason && (
                    <p className="mt-1 text-muted-foreground">{e.reason}</p>
                  )}
                </div>
                <div className="max-w-2/5 shrink-0 text-end text-muted-foreground">
                  <p className="tabular-nums">{time}</p>
                  <p className="truncate">{updateLogActor(t, e)}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
