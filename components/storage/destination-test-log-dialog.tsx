"use client";

import * as React from "react";
import { Check, CircleDashed, PlugZap, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/shared/code-block";
import { LogLines, LogRow } from "@/components/shared/log-line-row";
import { cn } from "@/lib/utils";
import { gql } from "@/lib/graphql-client";
import type { LogLevel } from "@/lib/types/deployment";
import { titleClass } from "@/components/shared/page-header";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

export type S3TestReportView = {
  ok: boolean;
  never: boolean;
  error: string;
  startedAt: string;
  durationMs: number;
  serverName: string;
  steps: {
    key: string;
    label: string;
    detail: string;
    status: "passed" | "failed" | "skipped";
  }[];
  lines: { level: string; text: string }[];
  command: string;
};

export const S3_TEST_REPORT_FIELDS = `
  ok never error startedAt durationMs serverName
  steps { key label detail status }
  lines { level text }
  command
`;

export function DestinationTestLogDialog({
  open,
  onOpenChange,
  destinationId,
  destinationName,
  onTested,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  destinationId: string;
  destinationName: string;
  onTested?: (report: S3TestReportView) => void;
}) {
  const t = useTranslations("backups");
  const [report, setReport] = React.useState<S3TestReportView | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [runError, setRunError] = React.useState<string | null>(null);
  const [running, setRunning] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    gql<{ destinationTestReport: S3TestReportView }>(
      `query ($id: ID!) { destinationTestReport(id: $id) { ${S3_TEST_REPORT_FIELDS} } }`,
      { id: destinationId },
      controller.signal,
    )
      .then((d) => setReport(d.destinationTestReport))
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(e instanceof Error ? e.message : t("testLog.loadFailed"));
      });
    return () => controller.abort();
  }, [open, destinationId, t]);

  function handleOpenChange(v: boolean) {
    if (!v) {
      setReport(null);
      setLoadError(null);
      setRunError(null);
    }
    onOpenChange(v);
  }

  function runAgain() {
    setRunning(true);
    setRunError(null);
    gql<{ testDestination: { report: S3TestReportView } }>(
      `mutation ($id: ID!) { testDestination(id: $id) { report { ${S3_TEST_REPORT_FIELDS} } } }`,
      { id: destinationId },
    )
      .then((d) => {
        setReport(d.testDestination.report);
        setLoadError(null);
        onTested?.(d.testDestination.report);
      })
      .catch((e: unknown) =>
        setRunError(
          e instanceof Error ? e.message : t("destination.testFailed"),
        ),
      )
      .finally(() => setRunning(false));
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("destination.log")}</DialogTitle>
          <DialogDescription>
            {t("testLog.description", { name: destinationName })}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[65vh] space-y-5 overflow-y-auto">
          {runError && (
            <p className="rounded-xl border border-destructive/30 bg-destructive-wash p-3 text-xs text-destructive">
              {runError}
            </p>
          )}
          {loadError ? (
            <p className="text-sm text-destructive">{loadError}</p>
          ) : report === null ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              {t("testLog.loading")}
            </div>
          ) : (
            <>
              <Verdict report={report} />
              {report.steps.length > 0 && <Steps steps={report.steps} />}
              <Section title={t("testLog.fullOutput")}>
                <LogLines className="max-h-72 rounded-lg border border-border">
                  {report.lines.map((l, i) => (
                    <LogRow key={i} level={l.level as LogLevel} text={l.text} />
                  ))}
                </LogLines>
              </Section>
              <Section
                title={t("testLog.reproduce")}
                hint={t("testLog.reproduceHint")}
              >
                <CodeBlock code={report.command} />
              </Section>
            </>
          )}
        </div>

        <DialogFooter>
          <Button size="sm" onClick={runAgain} disabled={running}>
            {running ? (
              <Spinner className="size-4" />
            ) : (
              <PlugZap className="size-4" />
            )}
            {report?.never ? t("destination.test") : t("testLog.testAgain")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Verdict({ report }: { report: S3TestReportView }) {
  const t = useTranslations("backups.testLog");
  const f = useFormats();
  const facts: { label: string; value: string }[] = [
    {
      label: t("ranOn"),
      value: report.serverName || t("noServer"),
    },
    {
      label: t("when"),
      value: report.startedAt ? f.timeAgo(report.startedAt) : t("never"),
    },
    {
      label: t("took"),
      value: report.durationMs
        ? `${f.fixed(report.durationMs / 1000, 2)}s`
        : "-",
    },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-border bg-surface p-4">
      <div>
        <p className="text-xs text-muted-foreground">{t("result")}</p>
        <Badge
          variant={
            report.never ? "warning" : report.ok ? "success" : "destructive"
          }
          className="mt-1"
        >
          {report.never
            ? t("notTested")
            : report.ok
              ? t("reachable")
              : t("failed")}
        </Badge>
      </div>
      {!report.never &&
        facts.map((f) => (
          <div key={f.label}>
            <p className="text-xs text-muted-foreground">{f.label}</p>
            <p className="mt-1 text-sm">{f.value}</p>
          </div>
        ))}
    </div>
  );
}

const STEP_ICON = {
  passed: Check,
  failed: X,
  skipped: CircleDashed,
} as const;

const STEP_CLASS = {
  passed: "text-[var(--success)]",
  failed: "text-destructive",
  skipped: "text-muted-foreground",
} as const;

function Steps({ steps }: { steps: S3TestReportView["steps"] }) {
  const t = useTranslations("backups.testLog");
  return (
    <Section title={t("checked")}>
      <ol className="space-y-2">
        {steps.map((s) => {
          const Icon = STEP_ICON[s.status];
          return (
            <li key={s.key} className="flex items-start gap-3">
              <Icon
                className={cn("mt-0.5 size-4 shrink-0", STEP_CLASS[s.status])}
              />
              <div className="min-w-0">
                <p
                  className={cn(
                    "text-sm",
                    s.status === "skipped" && "text-muted-foreground",
                  )}
                >
                  {s.label}
                </p>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {s.detail}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline gap-2">
        <p className={titleClass.group}>{title}</p>
        {hint && <p className="text-xs text-muted-foreground/70">{hint}</p>}
      </div>
      {children}
    </div>
  );
}
