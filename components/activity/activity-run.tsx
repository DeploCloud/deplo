"use client";

import * as React from "react";
import { Ban, Check } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Details,
  DetailsChevron,
  useDetailsOpen,
} from "@/components/motion/details";
import { Button } from "@/components/ui/button";
import Link from "@/components/ui/link";
import { Skeleton } from "@/components/ui/skeleton";
import { gqlAction } from "@/lib/graphql-client";
import type { ActivityRun, ActivityRunStep } from "@/lib/types/activity";
import type { AppLinks, DatabaseLinks } from "./activity-timeline";

const STEPS = /* GraphQL */ `
  query ExtensionRunSteps($runId: ID!, $instance: Boolean) {
    extensionRunSteps(runId: $runId, instance: $instance) {
      id
      action
      target
      allowed
      reason
      createdAt
    }
  }
`;

const FAILURES = ["crash", "timeout", "memory", "exception"] as const;

interface Links {
  appLinks?: AppLinks;
  databaseLinks?: DatabaseLinks;
}

/** Under an extension's entry: why it failed, and what it asked, read when opened. */
export function RunDetails({
  runId,
  run,
  instance,
  ...links
}: { runId: string; run: ActivityRun; instance: boolean } & Links) {
  const t = useTranslations("monitoring.activity.run");
  const failure = FAILURES.find((f) => f === run.failure);
  return (
    <div className="mt-1 space-y-1 text-sm">
      {failure && <p className="text-destructive">{t(`failure.${failure}`)}</p>}
      {run.error && (
        <p
          className="line-clamp-3 font-mono text-xs break-words text-muted-foreground"
          title={run.error}
        >
          {run.error}
        </p>
      )}
      <Details>
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground hover:text-foreground max-md:min-h-11 [&::-webkit-details-marker]:hidden">
          {t("show")}
          <DetailsChevron className="size-3.5" />
        </summary>
        <RunSteps runId={runId} instance={instance} {...links} />
      </Details>
    </div>
  );
}

function RunSteps({
  runId,
  instance,
  appLinks,
  databaseLinks,
}: { runId: string; instance: boolean } & Links) {
  const t = useTranslations("monitoring.activity.run");
  const common = useTranslations("common");
  const open = useDetailsOpen();
  const [steps, setSteps] = React.useState<ActivityRunStep[] | null>(null);
  const [error, setError] = React.useState("");

  const load = React.useCallback(
    () =>
      gqlAction<{ extensionRunSteps: ActivityRunStep[] }>(STEPS, {
        runId,
        instance,
      }).then((res) => {
        if (res.ok) setSteps(res.data?.extensionRunSteps ?? []);
        setError(res.ok ? "" : res.error);
      }),
    [runId, instance],
  );

  React.useEffect(() => {
    if (open) void load();
  }, [open, load]);

  if (error)
    return (
      <p className="mt-2 flex flex-wrap items-center gap-3 text-muted-foreground">
        {error}
        <Button variant="outline" size="sm" onClick={() => void load()}>
          {common("tryAgain")}
        </Button>
      </p>
    );
  if (!steps) return <Skeleton className="mt-2 h-4 w-56" />;
  if (steps.length === 0)
    return <p className="mt-2 text-muted-foreground">{t("none")}</p>;
  return (
    <ul className="mt-2 space-y-1.5">
      {steps.map((s) => (
        <li key={s.id} className="flex items-start gap-2">
          {s.allowed ? (
            <Check
              role="img"
              aria-label={t("allowed")}
              className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
            />
          ) : (
            <Ban
              role="img"
              aria-label={t("denied")}
              className="mt-0.5 size-3.5 shrink-0 text-destructive"
            />
          )}
          <div className="min-w-0">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-xs text-foreground">
                {s.action}
              </span>
              {s.target && (
                <StepTarget
                  id={s.target}
                  appLinks={appLinks}
                  databaseLinks={databaseLinks}
                />
              )}
            </p>
            {s.reason && (
              <p className="text-xs text-muted-foreground">
                {t("denied")}: {s.reason}
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function StepTarget({ id, appLinks, databaseLinks }: { id: string } & Links) {
  const app = appLinks?.[id];
  const database = databaseLinks?.[id];
  if (!app && !database)
    return (
      <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
        {id}
      </span>
    );
  return (
    <Link
      href={app ? `/apps/${app.slug}` : `/storage/databases/${id}`}
      className="text-xs font-medium text-foreground underline-offset-2 hover:underline"
    >
      {(app ?? database)!.name}
    </Link>
  );
}
