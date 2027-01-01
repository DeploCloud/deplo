"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CircleX, TriangleAlert, Info, CircleCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  LintDiagnostic,
  LintSeverity,
} from "@/lib/deploy/compose-lint/diagnostics";

const META: Record<
  LintSeverity,
  {
    icon: React.ComponentType<{ className?: string }>;
    tone: string;
  }
> = {
  error: { icon: CircleX, tone: "text-destructive" },
  warning: {
    icon: TriangleAlert,
    tone: "text-[var(--warning,#d97706)]",
  },
  info: { icon: Info, tone: "text-muted-foreground" },
};

/** The finding in the reader's language; a rule with no text of its own keeps its English. */
export function lintText(
  t: ReturnType<typeof useTranslations<"app.composeLint">>,
  d: LintDiagnostic,
): string {
  const key = `rules.${d.rule}` as "rules.empty";
  return t.has(key) ? t(key, d.params as never) : d.message;
}

export function ComposeLintSummary({
  diagnostics,
}: {
  diagnostics: LintDiagnostic[];
}) {
  const t = useTranslations("app.composeLint");
  const counts = React.useMemo(() => {
    const c: Record<LintSeverity, number> = { error: 0, warning: 0, info: 0 };
    for (const d of diagnostics) c[d.severity]++;
    return c;
  }, [diagnostics]);

  if (diagnostics.length === 0) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-[var(--success)]">
        <CircleCheck className="size-3.5" />
        {t("none")}
      </div>
    );
  }

  return (
    <div className="space-y-1.5 rounded-xl border border-border bg-surface p-2">
      <div className="flex items-center gap-3 text-xs font-medium">
        {(["error", "warning", "info"] as const).map((sev) =>
          counts[sev] > 0 ? (
            <span
              key={sev}
              className={cn("flex items-center gap-1", META[sev].tone)}
            >
              {React.createElement(META[sev].icon, { className: "size-3.5" })}
              {t(sev, { count: counts[sev] })}
            </span>
          ) : null,
        )}
      </div>
      <ul className="space-y-0.5">
        {diagnostics.map((d, i) => {
          const Icon = META[d.severity].icon;
          return (
            <li
              key={`${d.rule}-${d.line}-${i}`}
              className="flex items-start gap-1.5 text-xs text-muted-foreground"
            >
              <Icon
                className={cn("mt-0.5 size-3 shrink-0", META[d.severity].tone)}
              />
              <span>
                <span className="font-mono text-[10px] text-muted-foreground/70">
                  {t("line", { line: d.line })}
                </span>{" "}
                <span className="whitespace-pre-wrap">{lintText(t, d)}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
