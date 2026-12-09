"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  CircleCheck,
  CircleHelp,
  CircleX,
  Hourglass,
  Info,
  ListChecks,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { InfoTip } from "@/components/ui/info-tip";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { DocsLink } from "@/components/ui/docs-link";
import type { DocsTopic } from "@/lib/docs";
import { Spinner } from "@/components/ui/spinner";

type ReadinessSeverity = "pass" | "info" | "warn" | "fail" | "skip";
type ReadinessGroup =
  "agent" | "docker" | "routing" | "capacity" | "build" | "config";
type ReadinessVerdict = "ready" | "degraded" | "not_ready" | "provisioning";

interface ReadinessCheckRow {
  id: string;
  group: ReadinessGroup;
  label: string;
  severity: ReadinessSeverity;
  detail: string;
  hint: string | null;
}

interface ReadinessReportRow {
  serverId: string;
  serverName: string;
  checkedAt: string;
  verdict: ReadinessVerdict;
  summary: string;
  checks: ReadinessCheckRow[];
}

const CHECK_READINESS = /* GraphQL */ `
  mutation CheckServerReadiness($id: ID!) {
    checkServerReadiness(id: $id) {
      serverId
      serverName
      checkedAt
      verdict
      summary
      checks {
        id
        group
        label
        severity
        detail
        hint
      }
    }
  }
`;

const VERDICT_META: Record<
  ReadinessVerdict,
  {
    icon: React.ComponentType<{ className?: string }>;
    key: "ready" | "degraded" | "notReady" | "provisioning";
    box: string;
    tone: string;
  }
> = {
  ready: {
    icon: CircleCheck,
    key: "ready",
    box: "border-[var(--success)]/30 bg-[var(--success)]/10",
    tone: "text-[var(--success)]",
  },
  degraded: {
    icon: TriangleAlert,
    key: "degraded",
    box: "border-[var(--warning)]/30 bg-[var(--warning)]/10",
    tone: "text-[var(--warning)]",
  },
  not_ready: {
    icon: CircleX,
    key: "notReady",
    box: "border-destructive/30 bg-destructive-wash-strong",
    tone: "text-destructive",
  },
  provisioning: {
    icon: Hourglass,
    key: "provisioning",
    box: "border-border bg-surface",
    tone: "text-muted-foreground",
  },
};

const SEVERITY_META: Record<
  ReadinessSeverity,
  { icon: React.ComponentType<{ className?: string }>; tone: string }
> = {
  pass: { icon: CircleCheck, tone: "text-[var(--success)]" },
  info: { icon: Info, tone: "text-muted-foreground" },
  warn: { icon: TriangleAlert, tone: "text-[var(--warning)]" },
  fail: { icon: CircleX, tone: "text-destructive" },
  skip: { icon: CircleHelp, tone: "text-muted-foreground/70" },
};

const COUNTS: readonly {
  severity: Exclude<ReadinessSeverity, "info">;
  icon: React.ComponentType<{ className?: string }>;
  tone: string;
}[] = [
  {
    severity: "fail",
    icon: CircleX,
    tone: "text-destructive",
  },
  {
    severity: "warn",
    icon: TriangleAlert,
    tone: "text-[var(--warning)]",
  },
  {
    severity: "skip",
    icon: CircleHelp,
    tone: "text-muted-foreground",
  },
  {
    severity: "pass",
    icon: CircleCheck,
    tone: "text-[var(--success)]",
  },
];

const GROUP_ORDER: readonly ReadinessGroup[] = [
  "agent",
  "docker",
  "routing",
  "capacity",
  "build",
  "config",
];

const GROUP_DOCS: Partial<Record<ReadinessGroup, DocsTopic>> = {
  routing: "servers.requirements",
  capacity: "servers.requirements",
  build: "servers.readiness",
};

export function ServerReadinessDialog({
  serverId,
  serverName,
  open,
  onOpenChange,
}: {
  serverId: string;
  serverName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("servers.readiness");
  const tc = useTranslations("common");
  const runId = React.useRef(0);
  const [loading, setLoading] = React.useState(false);
  const [report, setReport] = React.useState<ReadinessReportRow | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const run = React.useCallback(
    (opts?: { reset?: boolean }) => {
      const id = ++runId.current;
      if (opts?.reset) setReport(null);
      setLoading(true);
      setError(null);
      (async () => {
        const res = await gqlAction<{
          checkServerReadiness: ReadinessReportRow;
        }>(CHECK_READINESS, { id: serverId });
        if (id !== runId.current) return;
        setLoading(false);
        if (!res.ok) {
          setError(res.error);
          toast.error(res.error);
          return;
        }
        if (!res.data) return;
        setReport(res.data.checkServerReadiness);
      })();
    },
    [serverId],
  );

  React.useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    run({ reset: true });
  }, [open, run]);

  const verdict = report ? VERDICT_META[report.verdict] : null;
  const VerdictIcon = verdict?.icon;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ListChecks className="size-4" />
            {t("title", { serverName })}
          </DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="servers.readiness" />
          </DialogDescription>
        </DialogHeader>

        <AnimatedHeight
          className="grid grid-cols-[minmax(0,1fr)] gap-4"
          scroll={false}
        >
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              {t("checkingServer", { serverName })}
            </div>
          ) : null}

          {error ? (
            <p className="py-6 text-sm text-destructive">{error}</p>
          ) : null}

          {report && verdict && VerdictIcon ? (
            <div className="space-y-4">
              <div
                className={cn(
                  "flex items-start gap-2 rounded-xl border p-3",
                  verdict.box,
                )}
              >
                <VerdictIcon
                  className={cn("mt-0.5 size-4 shrink-0", verdict.tone)}
                  aria-hidden
                />
                <div className="min-w-0">
                  <p className={cn("text-sm font-medium", verdict.tone)}>
                    {t(`verdicts.${verdict.key}`)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {report.summary}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                {COUNTS.map(({ severity, icon: Icon, tone }) => {
                  const n = report.checks.filter(
                    (c) => c.severity === severity,
                  ).length;
                  if (n === 0) return null;
                  return (
                    <span
                      key={severity}
                      className={cn(
                        "flex items-center gap-1 text-xs font-medium",
                        tone,
                      )}
                    >
                      <Icon className="size-3.5" aria-hidden />
                      {t(`counts.${severity}`, { count: n })}
                    </span>
                  );
                })}
              </div>

              <div className="space-y-4">
                {GROUP_ORDER.map((g) => {
                  const rows = report.checks.filter((c) => c.group === g);
                  if (rows.length === 0) return null;
                  const info =
                    g === "routing" || g === "capacity" || g === "build"
                      ? t(`groupInfo.${g}`)
                      : null;
                  return (
                    <div key={g} className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <h4 className="text-xs font-medium text-muted-foreground">
                          {t(`groups.${g}`)}
                        </h4>
                        {info ? (
                          <InfoTip content={info} docs={GROUP_DOCS[g]} />
                        ) : null}
                      </div>
                      <ul className="space-y-1.5">
                        {rows.map((c) => {
                          const Icon = SEVERITY_META[c.severity].icon;
                          return (
                            <li
                              key={c.id}
                              className="flex items-start gap-2 rounded-xl border border-border bg-background px-2.5 py-1.5"
                            >
                              <Icon
                                className={cn(
                                  "mt-0.5 size-4 shrink-0",
                                  SEVERITY_META[c.severity].tone,
                                )}
                                aria-hidden
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-medium">{c.label}</p>
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  {c.detail}
                                </p>
                                {c.hint ? (
                                  <p className="mt-0.5 text-[11px] text-muted-foreground/80">
                                    {c.hint}
                                  </p>
                                ) : null}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </AnimatedHeight>
        <DialogFooter>
          <Button variant="outline" onClick={() => run()} disabled={loading}>
            <Spinner icon={RefreshCw} spinning={loading} className="size-4" />
            {loading ? t("checking") : t("runAgain")}
          </Button>
          <Button onClick={() => onOpenChange(false)}>{tc("done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
