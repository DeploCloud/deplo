"use client";

import { ArrowRight, Server as ServerIcon, TriangleAlert } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  ServerUseBadge,
  type ServerUse,
} from "@/components/servers/server-role-badge";
import { databaseClashes } from "@/lib/deplo-move/database-clash";
import type { ActionResult } from "@/lib/result";
import type {
  MovePreviewServer,
  TargetMovePreview,
} from "@/lib/data/deplo-move/target-connect";
import { PeerLink } from "./peer-link";
import type { ServerMap } from "./use-move-in";
import { Spinner } from "@/components/ui/spinner";

const COUNTS: (keyof TargetMovePreview["counts"])[] = [
  "teams",
  "users",
  "apps",
  "databases",
  "servers",
];

type PreviewWords = ReturnType<typeof useTranslations<"move.preview">>;

const USE_OF: Record<MovePreviewServer["role"], ServerUse> = {
  workloads: "everything",
  storage: "storage",
  build: "build",
  import: "import",
};

function holds(t: PreviewWords, s: MovePreviewServer): string {
  if (s.apps > 0 && s.databases > 0)
    return t("holds.both", { apps: s.apps, databases: s.databases });
  if (s.apps > 0) return t("holds.apps", { count: s.apps });
  if (s.databases > 0) return t("holds.databases", { count: s.databases });
  if (s.role === "storage") return t("holds.backups");
  if (s.role === "build") return t("holds.builds");
  return s.role === "workloads" ? t("holds.noApps") : t("holds.nothing");
}

export function MovePreview({
  preview,
  map,
  onTarget,
  checking,
  onCheckAgain,
  onStart,
  onBack,
}: {
  preview: TargetMovePreview;
  map: ServerMap;
  onTarget: (from: string, to: string) => void;
  checking: boolean;
  onCheckAgain: () => void;
  onStart: () => Promise<ActionResult<unknown>>;
  onBack?: () => void;
}) {
  const t = useTranslations("move.preview");
  const tc = useTranslations("common");
  const format = useFormatter();
  // Server problems show on their row; a database clash follows the map as it is chosen now.
  const nameOf = (id: string) =>
    preview.targets.find((t) => t.id === id)?.name ?? "one server here";
  const clashesWith = (to: (from: string) => string | null | undefined) =>
    databaseClashes(preview.servers, to, nameOf);
  const asPreviewed = clashesWith(
    (from) => preview.servers.find((s) => s.id === from)?.target,
  );
  const clashes = databaseClashes(
    preview.servers,
    (from) => map[from],
    (id) =>
      preview.targets.find((x) => x.id === id)?.name ?? t("oneServerHere"),
    (c) =>
      t("clash", {
        databases: format.list(
          c.databases.map((d) =>
            t("clashDatabase", { database: d.name, server: d.server }),
          ),
        ),
        count: c.databases.length,
        host: c.host,
        server: c.target,
        from: format.list(c.from, { type: "disjunction" }),
      }),
  );
  const otherProblems = preview.problems.filter(
    (p) =>
      !preview.servers.some((s) => s.problem === p) && !asPreviewed.includes(p),
  );
  const blocked =
    preview.servers.some((s) => s.problem) ||
    otherProblems.length > 0 ||
    clashes.length > 0;
  const unmapped = preview.servers.some(
    (s) => s.choices.length > 0 && !map[s.id],
  );

  return (
    <div className="space-y-4 border-t border-border pt-4">
      <div>
        <p className="text-sm font-medium">
          {t.rich("peer", {
            version: preview.version,
            peer: () => <PeerLink url={preview.peerUrl} />,
          })}
        </p>
        <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {COUNTS.map((key) => (
            <div
              key={key}
              className="flex flex-col-reverse rounded-xl border border-border bg-surface px-3 py-2"
            >
              <dt className="text-xs text-muted-foreground">
                {t(`counts.${key}`, { count: preview.counts[key] })}
              </dt>
              <dd className="text-lg font-semibold tabular-nums">
                {preview.counts[key]}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {preview.servers.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {preview.servers.map((s) => (
            <ServerRow
              key={s.id}
              server={s}
              targets={preview.targets}
              value={map[s.id] ?? ""}
              onChange={(to) => onTarget(s.id, to)}
            />
          ))}
        </ul>
      )}

      {(otherProblems.length > 0 ||
        clashes.length > 0 ||
        preview.warnings.length > 0) && (
        <ul className="space-y-1 text-sm">
          {[...otherProblems, ...clashes].map((p) => (
            <li key={p} className="text-destructive">
              {p}
            </li>
          ))}
          {preview.warnings.map((w) => (
            <li key={w} className="flex items-start gap-2 text-warning">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {w}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {onBack && (
          <Button variant="outline" onClick={onBack}>
            {tc("back")}
          </Button>
        )}
        <Button
          variant="outline"
          onClick={onCheckAgain}
          disabled={checking}
          className={onBack ? "ml-auto" : undefined}
        >
          {checking && <Spinner className="size-4" />}
          {t("checkAgain")}
        </Button>
        <ConfirmAction
          trigger={<Button disabled={blocked || unmapped}>{t("start")}</Button>}
          title={t("startTitle")}
          description={t.rich("startBody", {
            strong: (c) => <strong>{c}</strong>,
          })}
          consequence={t("startConsequence", { url: preview.peerUrl })}
          confirmLabel={t("start")}
          onConfirm={onStart}
        />
      </div>
    </div>
  );
}

function ServerRow({
  server: s,
  targets,
  value,
  onChange,
}: {
  server: MovePreviewServer;
  targets: TargetMovePreview["targets"];
  value: string;
  onChange: (to: string) => void;
}) {
  const t = useTranslations("move.preview");
  const offered = targets.filter((t) => s.choices.includes(t.id));
  return (
    <li className="space-y-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ServerIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="font-medium">{s.name}</span>
        <span className="font-mono text-xs text-muted-foreground">
          {s.address}
        </span>
        <ServerUseBadge use={USE_OF[s.role]} />
        {s.isPanelHost && (
          <Badge variant="info" title={t("oldHostInfo")}>
            {t("oldHost")}
          </Badge>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-28 text-muted-foreground">{holds(t, s)}</span>
        <ArrowRight
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        {offered.length > 0 ? (
          <Select value={value} onValueChange={onChange}>
            <SelectTrigger
              className="w-full sm:w-64"
              aria-label={t("serverFor", { name: s.name })}
            >
              <SelectValue placeholder={t("chooseServer")} />
            </SelectTrigger>
            <SelectContent>
              {offered.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.isThisMachine
                    ? t("thisMachine", { name: o.name })
                    : o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : s.role === "import" ? (
          <span className="text-muted-foreground">{t("staysOld")}</span>
        ) : null}
      </div>
      {s.problem && <p className="text-sm text-destructive">{s.problem}</p>}
    </li>
  );
}
