"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { gql, gqlAction } from "@/lib/graphql-client";
import {
  expectServerToLeave,
  getServerConnectionSnapshot,
  subscribeServerConnection,
} from "@/lib/server-connection";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { poll } from "@/components/shared/use-poll";
import { DocsLink } from "@/components/ui/docs-link";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StepShell } from "@/components/settings/migrations/step-shell";
import type { TakeoverMode } from "@/components/settings/migrations/steps";
import { Spinner } from "@/components/ui/spinner";
import { panelFollower } from "./follow-panel";

const STATUS = /* GraphQL */ `
  query TakeoverStatus {
    takeover {
      state
    }
  }
`;

const TAKE_PORTS = /* GraphQL */ `
  mutation RequestTakeover(
    $runId: ID
    $noOtherTeams: Boolean
    $discardData: Boolean
    $acceptDataLoss: Boolean
  ) {
    requestTakeover(
      runId: $runId
      noOtherTeams: $noOtherTeams
      discardData: $discardData
      acceptDataLoss: $acceptDataLoss
    ) {
      state
    }
  }
`;

const DATA_LOSS = /* GraphQL */ `
  query TakeoverDataLoss {
    takeover {
      dataLoss
    }
  }
`;

const CANCEL = /* GraphQL */ `
  mutation CancelTakeover($apiKey: String) {
    cancelTakeover(apiKey: $apiKey) {
      restarted
      left
    }
  }
`;

export type TakeoverState =
  | "pending"
  | "ready"
  | "failed"
  | "done"
  | "removing"
  | "removed"
  | "cancelled";

const POLL_MS = 3000;
const SLOW_MS = 60_000;
const CERT_GRACE_MS = 180_000;

export function takeoverLandingUrl(finalUrl: string, platformLabel: string) {
  return `${finalUrl}/?welcome=1&takeover=${encodeURIComponent(platformLabel)}`;
}

export function TakeoverStep({
  platformLabel,
  mode,
  state,
  error,
  finishedRunId,
  finalUrl,
  dataLoss = [],
}: {
  platformLabel: string;
  mode: TakeoverMode;
  state: Exclude<TakeoverState, "cancelled">;
  error: string | null;
  finishedRunId: string | null;
  finalUrl: string;
  dataLoss?: string[];
}) {
  if (state !== "pending" && state !== "failed")
    return (
      <TakeoverWaiting
        platformLabel={platformLabel}
        state={state}
        finalUrl={finalUrl}
      />
    );
  return (
    <TakeoverConfirm
      platformLabel={platformLabel}
      mode={mode}
      finishedRunId={finishedRunId}
      error={state === "failed" ? (error ?? "") : null}
      dataLoss={dataLoss}
    />
  );
}

function TakeoverConfirm({
  platformLabel,
  mode,
  finishedRunId,
  error,
  dataLoss,
}: {
  platformLabel: string;
  mode: TakeoverMode;
  finishedRunId: string | null;
  error: string | null;
  dataLoss: string[];
}) {
  const t = useTranslations("takeover.confirm");
  const tt = useTranslations("takeover");
  const tc = useTranslations("common");
  const router = useRouter();
  const [retrying, setRetrying] = React.useState(false);
  const clean = mode === "clean";
  const [loss, setLoss] = React.useState(dataLoss);
  const readLoss = () => {
    void gql<{ takeover: { dataLoss: string[] } | null }>(DATA_LOSS)
      .then((d) => setLoss(d.takeover?.dataLoss ?? []))
      .catch(() => {});
  };
  const lossy = !clean && loss.length > 0;
  const [lossAccepted, setLossAccepted] = React.useState(false);
  const [understood, setUnderstood] = React.useState(false);

  const args = (agreed: boolean) => ({
    runId: clean ? null : finishedRunId,
    noOtherTeams: clean ? null : agreed,
    discardData: clean,
    acceptDataLoss: lossy ? lossAccepted : null,
  });

  async function retry() {
    setRetrying(true);
    const res = await gqlAction(TAKE_PORTS, {
      ...args(true),
      acceptDataLoss: clean ? null : true,
    });
    if (!res.ok) {
      setRetrying(false);
      toast.error(res.error);
      return;
    }
    router.refresh();
  }

  return (
    <StepShell
      hero
      title={
        clean ? t("deleteTitle", { platform: platformLabel }) : t("takeOver")
      }
      lead={
        clean
          ? t("deleteLead", { platform: platformLabel })
          : t("takeLead", { platform: platformLabel })
      }
    >
      {error !== null && (
        <div className="flex w-full items-start gap-2 rounded-xl border border-destructive/40 bg-destructive-wash-strong p-3 text-left text-sm leading-relaxed">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0">
            <p className="font-medium">
              {t("portsBack", { platform: platformLabel })}
            </p>
            {error && (
              <p className="mt-1 break-words text-muted-foreground">{error}</p>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center justify-center gap-3">
        {error !== null ? (
          <Button onClick={retry} disabled={retrying}>
            {retrying && <Spinner className="" />}
            {tc("tryAgain")}
          </Button>
        ) : (
          <ConfirmAction
            trigger={
              <Button>{clean ? t("deleteTrigger") : t("takeOver")}</Button>
            }
            onOpenChange={(v) => {
              if (v) readLoss();
            }}
            title={
              clean
                ? t("deleteDialogTitle", { platform: platformLabel })
                : t("takeDialogTitle", { platform: platformLabel })
            }
            description={
              <>
                {t.rich("description", {
                  platform: platformLabel,
                  strong: (c) => <strong>{c}</strong>,
                })}{" "}
                <DocsLink topic="migration.takeover" />
              </>
            }
            consequence={clean ? t("deleteConsequence") : t("takeConsequence")}
            extra={
              <div className="grid gap-2">
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-wash-strong p-3 text-sm leading-relaxed">
                  <Checkbox
                    checked={understood}
                    onCheckedChange={(v) => setUnderstood(v === true)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">
                      {clean
                        ? t("deleteUnderstand")
                        : t("takeUnderstand", { platform: platformLabel })}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {clean
                        ? t("deleteUnderstandHint")
                        : t("takeUnderstandHint")}
                    </span>
                  </span>
                </label>
                {lossy && (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-destructive/40 bg-destructive-wash-strong p-3 text-sm leading-relaxed">
                    <Checkbox
                      checked={lossAccepted}
                      onCheckedChange={(v) => setLossAccepted(v === true)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-medium">
                        {t("loss", {
                          count: loss.length,
                          first: loss[0],
                          list: loss.join(", "),
                        })}
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {t("lossHint", { platform: platformLabel })}
                      </span>
                    </span>
                  </label>
                )}
              </div>
            }
            confirmDisabled={!understood || (lossy && !lossAccepted)}
            confirmText={platformLabel.toLowerCase()}
            confirmLabel={clean ? t("deleteConfirm") : t("takeConfirm")}
            variant={clean ? "destructive" : "default"}
            successMessage={tt("movingPorts")}
            optimistic
            onConfirm={async () => {
              const res = await gqlAction(TAKE_PORTS, args(understood));
              if (res.ok) router.refresh();
              else readLoss();
              return res;
            }}
          />
        )}
      </div>
    </StepShell>
  );
}

function onFinalOrigin(finalUrl: string): boolean {
  try {
    return window.location.origin === new URL(finalUrl).origin;
  } catch {
    return false;
  }
}

function TakeoverWaiting({
  platformLabel,
  state,
  finalUrl,
}: {
  platformLabel: string;
  state: Exclude<TakeoverState, "cancelled" | "pending" | "failed">;
  finalUrl: string;
}) {
  const t = useTranslations("takeover.waiting");
  const tt = useTranslations("takeover");
  const router = useRouter();
  const [slow, setSlow] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    const started = Date.now();
    let removedAt: number | null = null;
    let follow: ReturnType<typeof panelFollower> | null = null;
    const tick = async (signal: AbortSignal) => {
      try {
        const d = await gql<{ takeover: { state: TakeoverState } | null }>(
          STATUS,
          undefined,
          signal,
        );
        if (!live) return;
        follow = null;
        const s = d.takeover?.state;
        if (s === "removed") removedAt ??= Date.now();
        else if (s && s !== state) router.refresh();
      } catch {
        follow ??= panelFollower(Date.now());
      }
      if (!live) return;
      if (removedAt != null && onFinalOrigin(finalUrl)) {
        window.location.replace(takeoverLandingUrl(finalUrl, platformLabel));
        return;
      }
      if ((removedAt != null || follow) && !onFinalOrigin(finalUrl)) {
        const target =
          removedAt != null
            ? takeoverLandingUrl(finalUrl, platformLabel)
            : `${finalUrl}/takeover`;
        const answers = await fetch(`${finalUrl}/api/health`, {
          cache: "no-store",
          signal,
        })
          .then((r) => r.ok)
          .catch(() => false);
        if (!live) return;
        const leave =
          removedAt != null
            ? answers || Date.now() - removedAt > CERT_GRACE_MS
            : follow?.(answers, Date.now());
        if (leave) return window.location.replace(target);
      }
      if (live && Date.now() - started > SLOW_MS) setSlow(true);
    };
    const p = poll(tick, POLL_MS, () => {}, { immediate: false });
    return () => {
      live = false;
      p.stop();
    };
  }, [router, state, finalUrl, platformLabel]);

  if (state !== "ready")
    return (
      <Working
        title={t("removingTitle", { platform: platformLabel })}
        body={t("removingBody", { platform: platformLabel })}
      />
    );

  return (
    <Working
      title={tt("movingPorts")}
      body={t("movingBody", { platform: platformLabel })}
    >
      {slow && (
        <SlowNote>
          {t.rich("slow", {
            url: finalUrl,
            link: (c) => (
              <a className="underline underline-offset-4" href={finalUrl}>
                {c}
              </a>
            ),
          })}
        </SlowNote>
      )}
    </Working>
  );
}

export function TakeoverCancel({
  platformLabel,
  platformPort,
  tokenLabel,
}: {
  platformLabel: string;
  platformPort: number;
  tokenLabel: string;
}) {
  const t = useTranslations("takeover.cancel");
  const gone =
    React.useSyncExternalStore(
      subscribeServerConnection,
      getServerConnectionSnapshot,
      () => "connected" as const,
    ) === "disconnected";
  const [cancelKey, setCancelKey] = React.useState("");
  const [cancelling, setCancelling] = React.useState(false);

  if (cancelling)
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-background px-4">
        <div className="w-full max-w-xl">
          {gone ? (
            <StepShell
              hero
              title={t("goneTitle")}
              lead={t("goneBody", { platform: platformLabel })}
            >
              <div className="flex justify-center">
                <Button asChild>
                  <a
                    href={`http://${window.location.hostname}:${platformPort}`}
                  >
                    {t("goneOpen", { platform: platformLabel })}
                  </a>
                </Button>
              </div>
            </StepShell>
          ) : (
            <Working
              spinner
              title={t("leavingTitle")}
              body={t("leavingBody", { platform: platformLabel })}
            />
          )}
        </div>
      </div>
    );

  return (
    <p className="text-center text-xs text-muted-foreground">
      {t("changedMind")}{" "}
      <ConfirmAction
        trigger={
          <Button
            variant="link"
            className="h-auto p-0 text-xs text-muted-foreground hover:text-foreground"
          >
            {t("trigger")}
          </Button>
        }
        title={t("title", { platform: platformLabel })}
        description={
          <>
            {t.rich("description", {
              platform: platformLabel,
              strong: (c) => <strong>{c}</strong>,
            })}
          </>
        }
        extra={
          <div className="grid gap-1.5">
            <Label htmlFor="cancel-key">
              {t("keyLabel", { token: tokenLabel })}
            </Label>
            <Input
              id="cancel-key"
              type="password"
              autoComplete="off"
              value={cancelKey}
              onChange={(e) => setCancelKey(e.target.value)}
              placeholder={t("keyPlaceholder", { token: tokenLabel })}
            />
          </div>
        }
        confirmLabel={t("confirm")}
        optimistic
        onConfirm={async () => {
          const res = await gqlAction<
            { cancelTakeover: { restarted: number; left: string[] } },
            { restarted: number; left: string[] }
          >(CANCEL, { apiKey: cancelKey || null }, (d) => d.cancelTakeover);
          if (res.ok) {
            expectServerToLeave();
            setCancelling(true);
            const left = res.data?.left ?? [];
            if (left.length > 0)
              toast.warning(
                t("partial", {
                  restarted: res.data?.restarted ?? 0,
                  left: left.join("; "),
                }),
              );
          }
          return res;
        }}
      />
    </p>
  );
}

function Working({
  title,
  body,
  spinner = false,
  children,
}: {
  title: string;
  body: React.ReactNode;
  spinner?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <StepShell hero title={`${title}...`} lead={body}>
      {spinner && <Spinner className="mx-auto size-5 text-muted-foreground" />}
      {children}
    </StepShell>
  );
}

function SlowNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-wash-strong p-3 text-left text-sm leading-relaxed text-warning">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 text-foreground">{children}</span>
    </div>
  );
}
