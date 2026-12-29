"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  History,
  Moon,
  Package,
  ShieldAlert,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";

import {
  CapabilityTip,
  useAppCan,
  useAppReadOnly,
} from "@/components/apps/app-capabilities";
import { LoadingText } from "@/components/apps/settings/settings-loading";
import {
  FeatureRow,
  RowsCard,
} from "@/components/apps/settings/settings-shared";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { Button } from "@/components/ui/button";
import { DocsLink } from "@/components/ui/docs-link";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { isStuck, nextArrives } from "@/lib/apps/store-update-state";
import type {
  StoreApp,
  StoreAppLast,
  StoreAppNext,
} from "@/lib/data/app-store/read";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import { useRouter } from "@/lib/nav";
import { useAction } from "@/lib/use-graphql";

type Next = Omit<StoreAppNext, "message"> & { message: string | null };

const UPDATE = /* GraphQL */ `
  mutation ($id: ID!) {
    updateStoreApp(id: $id) {
      id
    }
  }
`;

const GO_BACK = /* GraphQL */ `
  mutation ($id: ID!) {
    goBackStoreApp(id: $id) {
      id
    }
  }
`;

const SET_AUTO = /* GraphQL */ `
  mutation ($id: ID!, $enabled: Boolean!) {
    updateAppSettings(id: $id, input: { storeAutoUpdate: $enabled }) {
      id
    }
  }
`;

const strong = (c: React.ReactNode) => <strong>{c}</strong>;

function useRun(appId: string) {
  const router = useRouter();
  return async (mutation: string) => {
    const res = await gqlAction(mutation, { id: appId });
    if (res.ok) router.refresh();
    return res;
  };
}

export function StoreUpdates({
  appId,
  version,
  autoUpdate,
  next,
  nextBlocked,
  notCopied,
  last,
  running,
}: {
  appId: string;
  version: string;
  autoUpdate: boolean;
  next: Next | null;
  nextBlocked: StoreApp["nextBlocked"];
  notCopied: string[] | null;
  last: StoreAppLast | null;
  running: boolean;
}) {
  const t = useTranslations("appSettings.updates");
  const updating = last?.status === "running";
  const stuck = isStuck(last);
  return (
    <RowsCard
      icon={Package}
      title={<LoadingText>{t("version", { version })}</LoadingText>}
      info={t("auto.info")}
      docs="store.updates"
    >
      <AnimatedHeight>
        <div role="status">
          {updating ? (
            <RunningRow last={last} />
          ) : stuck ? null : next ? (
            <NextRow
              appId={appId}
              next={next}
              autoUpdate={autoUpdate}
              notCopied={notCopied}
              running={running}
            />
          ) : nextBlocked ? (
            <FeatureRow
              icon={CircleAlert}
              title={t(`blocked.${nextBlocked}.title`)}
              description={t(`blocked.${nextBlocked}.body`)}
            />
          ) : (
            <FeatureRow
              icon={CircleCheck}
              title={t("state.latest")}
              description={t("state.latestBody")}
            />
          )}
        </div>
        {last && !updating && <LastRow appId={appId} last={last} />}
      </AnimatedHeight>
      <AutoRow appId={appId} enabled={autoUpdate} held={updating || stuck} />
    </RowsCard>
  );
}

function RunningRow({ last }: { last: StoreAppLast }) {
  const t = useTranslations("appSettings.updates");
  const back = last.phase === "restoring";
  return (
    <FeatureRow
      icon={Spinner}
      title={
        back
          ? t("running.back", { version: last.fromVersion })
          : t("running.title", { version: last.toVersion })
      }
      description={
        <>
          {t(`phase.${last.phase ?? "starting"}`)}. {t("running.leave")}
        </>
      }
    />
  );
}

function NextRow({
  appId,
  next,
  autoUpdate,
  notCopied,
  running,
}: {
  appId: string;
  next: Next;
  autoUpdate: boolean;
  notCopied: string[] | null;
  running: boolean;
}) {
  const t = useTranslations("appSettings.updates");
  const f = useFormats();
  const run = useRun(appId);
  const can = useAppCan("deploy_apps");
  const readOnly = useAppReadOnly();
  const [now] = React.useState(Date.now);
  const { version } = next;
  const app = { autoUpdate, running, copiesAll: !notCopied };
  const message = next.message && (
    <p className="rounded-xl border border-border bg-surface p-3 text-sm whitespace-pre-line">
      {next.message}
    </p>
  );
  return (
    <FeatureRow
      icon={next.security ? ShieldAlert : CircleArrowUp}
      title={t(next.security ? "state.security" : "state.available", {
        version,
      })}
      description={
        <span suppressHydrationWarning>
          {t(`when.${nextArrives(next, app, now)}`, {
            date: next.autoFrom ? f.date(next.autoFrom) : "",
          })}
        </span>
      }
      control={
        can &&
        !readOnly && (
          <ConfirmAction
            trigger={<Button size="sm">{t("update.action")}</Button>}
            variant="default"
            title={t("update.title", { version })}
            description={t.rich("update.body", { strong })}
            consequence={
              notCopied && t("update.outside", { names: f.list(notCopied) })
            }
            extra={message}
            confirmLabel={t("update.action")}
            onConfirm={() => run(UPDATE)}
          />
        )
      }
    >
      {message && <div className="mt-3">{message}</div>}
    </FeatureRow>
  );
}

function LastRow({ appId, last }: { appId: string; last: StoreAppLast }) {
  const t = useTranslations("appSettings.updates");
  const f = useFormats();
  const run = useRun(appId);
  const can = useAppCan("restore_backups");
  const readOnly = useAppReadOnly();
  const [pending, start] = useAction();
  const { fromVersion, toVersion } = last;
  const ago = f.timeAgo(last.finishedAt ?? last.startedAt);
  const mayGoBack = last.canGoBack && can && !readOnly;

  const error = last.error && (
    <p className="mt-3 rounded-xl border border-border bg-surface p-3 text-xs break-words whitespace-pre-line text-muted-foreground">
      {last.error}
    </p>
  );

  if (last.status === "undone")
    return (
      <FeatureRow
        icon={Undo2}
        title={t("last.undone", { version: fromVersion })}
        description={t("last.undoneBody", { version: toVersion, ago })}
      >
        {error}
      </FeatureRow>
    );

  if (last.status === "failed") {
    const stuck = isStuck(last);
    return (
      <FeatureRow
        icon={TriangleAlert}
        title={
          stuck
            ? t("last.stuck", { version: fromVersion })
            : t("last.failed", { version: toVersion })
        }
        description={
          stuck
            ? t("last.stuckBody")
            : t(last.dataBack ? "last.failedBody" : "last.failedKept", {
                version: fromVersion,
                ago,
              })
        }
        control={
          mayGoBack && (
            <Button
              size="sm"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const res = await run(GO_BACK);
                  if (!res.ok) toast.error(res.error);
                })
              }
            >
              {t("back.action")}
            </Button>
          )
        }
      >
        {error}
      </FeatureRow>
    );
  }

  return (
    <FeatureRow
      icon={History}
      title={t("last.done", { version: toVersion })}
      description={t(last.automatic ? "last.doneAuto" : "last.doneYou", {
        ago,
      })}
      control={
        mayGoBack && (
          <ConfirmAction
            trigger={
              <Button size="sm" variant="outline">
                {t("back.action")}
              </Button>
            }
            title={t("back.title", { version: fromVersion })}
            description={
              <>
                {t.rich("back.body", {
                  version: fromVersion,
                  date: f.dateTime(last.startedAt),
                  strong,
                })}{" "}
                <DocsLink topic="store.goBack" />
              </>
            }
            consequence={t("back.lost")}
            confirmLabel={t("back.action")}
            onConfirm={() => run(GO_BACK)}
          />
        )
      }
    />
  );
}

function AutoRow({
  appId,
  enabled,
  held,
}: {
  appId: string;
  enabled: boolean;
  held: boolean;
}) {
  const t = useTranslations("appSettings.updates.auto");
  const can = useAppCan("configure_apps");
  const draft = useSavedDraft(enabled, {
    anchor: "automatic-updates",
    save: (value) => gqlAction(SET_AUTO, { id: appId, enabled: value }),
  });
  return (
    <FeatureRow
      id="automatic-updates"
      changed={draft.dirty}
      icon={Moon}
      title={t("title")}
      description={t("description")}
      control={
        <CapabilityTip cap="configure_apps">
          <Switch
            checked={draft.value}
            onCheckedChange={draft.set}
            disabled={!can || held}
            aria-label={t("title")}
          />
        </CapabilityTip>
      }
    />
  );
}
