"use client";

import * as React from "react";
import type { EventName } from "@deplocloud/sdk/manifest";
import { ArrowRight, Ban, Check } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Details,
  DetailsChevron,
  useDetailsOpen,
} from "@/components/motion/details";
import { ExtensionIcon } from "@/components/layout/extension-pages";
import { plainText } from "@/components/settings/extensions/plain-permissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import Link from "@/components/ui/link";
import { Skeleton } from "@/components/ui/skeleton";
import { gqlAction } from "@/lib/graphql-client";
import { alertsOf, STATE_EVENTS } from "@/lib/extensions/events";
import { plainSentences } from "@/lib/extensions/plain";
import { useFormats } from "@/lib/i18n/format";
import type { ActivityRun, ActivityRunStep } from "@/lib/types/activity";
import { ActivityClock } from "./activity-clock";
import { messageWithLink } from "./activity-message";
import {
  type ActivityItem,
  type AppLinks,
  type DatabaseLinks,
} from "./activity-item";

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

// The rest are counted: a run that touched every app would fill the page.
const SHOWN_CHANGES = 5;

const FAILURES = ["crash", "timeout", "memory", "exception"] as const;

interface Links {
  appLinks?: AppLinks;
  databaseLinks?: DatabaseLinks;
}

/** One run of an extension: who or what started it, what it changed, and on request all it asked. */
export function RunRow({
  item,
  run,
  repeats,
  ...links
}: {
  item: ActivityItem;
  run: ActivityRun;
  repeats: ActivityItem[];
} & Links) {
  const t = useTranslations("monitoring.activity");
  const f = useFormats();
  const alerts = useTranslations("integrations.alerts");
  const many = repeats.length > 1;
  const [event] = alertsOf([run.action as EventName]);
  const changed = STATE_EVENTS.find((e) => e === run.action);
  const started =
    run.trigger === "install"
      ? item.message
      : t(`run.trigger.${run.trigger as "ui"}`, {
          person: item.actor,
          action: event
            ? alerts(`catalog.${event}.label`)
            : changed
              ? t(
                  changed === "app.state_changed"
                    ? "run.stateChanged.app"
                    : "run.stateChanged.team",
                )
              : (run.label ?? run.action),
        });
  const failure = FAILURES.find((f) => f === run.failure);
  return (
    <li className="relative flex items-start gap-3">
      <span className="relative flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary ring-4 ring-background">
        <ExtensionIcon url={run.iconUrl} className="size-4" />
      </span>
      <div className="min-w-0 flex-1 text-sm text-muted-foreground">
        <p className="flex min-h-8 flex-wrap content-center items-baseline gap-x-1.5">
          <span className="font-medium text-foreground">
            {run.extensionName ?? item.actor}
          </span>
          <time
            dateTime={item.createdAt}
            title={new Date(item.createdAt).toUTCString()}
            suppressHydrationWarning
          >
            {f.timeAgoShort(item.createdAt)}
          </time>
          <span className="tabular-nums">
            ·{" "}
            {many ? (
              t("times", { count: repeats.length })
            ) : (
              <ActivityClock iso={item.createdAt} full />
            )}
          </span>
          {failure && (
            <Badge variant="destructive" className="self-center">
              {t("run.failed")}
            </Badge>
          )}
          {run.denied && (
            <Badge variant="secondary" className="self-center">
              {t("run.denied")}
            </Badge>
          )}
        </p>
        <p className="mt-1 max-w-lg text-balance">
          {started}
          {run.changes.length === 0 && !failure && !run.denied && (
            <> {t("run.unchanged")}</>
          )}
        </p>
        {run.changes.length > 0 && (
          <ul className="mt-1 space-y-1">
            {run.changes.slice(0, SHOWN_CHANGES).map((c) => (
              <li key={c.id} className="flex items-start gap-2 text-foreground">
                <ArrowRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground rtl:rotate-180" />
                <span className="min-w-0 break-words">
                  {messageWithLink(
                    c,
                    links.appLinks,
                    links.databaseLinks,
                    true,
                  )}
                </span>
              </li>
            ))}
            {run.changes.length > SHOWN_CHANGES && (
              <li className="ps-5.5">
                {t("run.moreChanges", {
                  count: run.changes.length - SHOWN_CHANGES,
                })}
              </li>
            )}
          </ul>
        )}
        {failure && (
          <p className="mt-1 text-destructive">{t(`run.failure.${failure}`)}</p>
        )}
        {run.error && (
          <p
            className="mt-1 line-clamp-3 font-mono text-xs break-words"
            title={run.error}
          >
            {run.error}
          </p>
        )}
        {many ? (
          <RunDetails label={t("run.show")}>
            {repeats.map((entry) => (
              <RunDetails
                key={entry.id}
                label={<ActivityClock iso={entry.createdAt} full />}
              >
                <RunSteps
                  runId={entry.id}
                  instance={entry.teamId === null}
                  {...links}
                />
              </RunDetails>
            ))}
          </RunDetails>
        ) : (
          <RunDetails label={t("run.show")}>
            <RunSteps
              runId={item.id}
              instance={item.teamId === null}
              {...links}
            />
          </RunDetails>
        )}
      </div>
    </li>
  );
}

function RunDetails({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Details>
      <summary className="mt-1 inline-flex cursor-pointer list-none items-center gap-1 text-xs tabular-nums hover:text-foreground max-md:min-h-11 [&::-webkit-details-marker]:hidden">
        {label}
        <DetailsChevron className="size-3.5" />
      </summary>
      <div className="ps-3">{children}</div>
    </Details>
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
    <ul className="my-2 space-y-1.5">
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
              <StepText step={s} />
              {s.target && s.action !== FETCH && (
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

const FETCH = "net.fetch";

function StepText({ step: { action, target } }: { step: ActivityRunStep }) {
  const t = useTranslations("platform.extensions");
  const [sentence] = plainSentences([
    action === FETCH && target ? `${FETCH}: ${target}` : action,
  ]);
  if (sentence.key === "unknown")
    return <span className="font-mono text-xs text-foreground">{action}</span>;
  return (
    <span className="text-foreground" title={action}>
      {plainText(t, {})(sentence)}
    </span>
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
