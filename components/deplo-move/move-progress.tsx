"use client";

import * as React from "react";
import {
  Box,
  CircleCheck,
  CircleDashed,
  CircleX,
  Database,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { DocsLink } from "@/components/ui/docs-link";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Stagger } from "@/components/motion/stagger";
import { usePoll } from "@/components/shared/use-poll";
import { gqlAction } from "@/lib/graphql-client";
import type { ActionResult } from "@/lib/result";
import type {
  MoveStatus,
  MoveStatusStepState,
} from "@/lib/data/deplo-move/target-status";
import { cn } from "@/lib/utils";
import { PeerLink } from "./peer-link";
import { Spinner } from "@/components/ui/spinner";

// What the public progress page knows about a move: no name of whoever started it.
export type MoveView = Omit<MoveStatus, "startedBy">;

const STATUS_FIELDS = `
  id
  state
  error
  peerUrl
  setupPath
  rowsCopied
  unreadable
  createdAt
  finishedAt
  canRetry
  canCancel
  canFinishWithoutSource
  canSkip
  needsAdminSignIn
  steps {
    key
    state
  }
  servers {
    id
    name
    targetId
    targetName
  }
  workloads {
    kind
    id
    name
    state
    error
  }
`;

const DEPLO_MOVE_STATUS = /* GraphQL */ `
  query DeploMoveStatus($id: ID!) {
    deploMoveStatus(id: $id) {
      ${STATUS_FIELDS}
    }
  }
`;

const RETRY_DEPLO_MOVE = /* GraphQL */ `
  mutation RetryDeploMove($id: ID!) {
    retryDeploMove(id: $id) {
      ${STATUS_FIELDS}
    }
  }
`;

const CANCEL_DEPLO_MOVE = /* GraphQL */ `
  mutation CancelDeploMove($id: ID!) {
    cancelDeploMove(id: $id) {
      ${STATUS_FIELDS}
    }
  }
`;

const FINISH_WITHOUT_SOURCE = /* GraphQL */ `
  mutation FinishDeploMoveWithoutSource($id: ID!) {
    finishDeploMoveWithoutSource(id: $id) {
      ${STATUS_FIELDS}
    }
  }
`;

const SKIP_WORKLOAD = /* GraphQL */ `
  mutation SkipDeploMoveWorkload(
    $id: ID!
    $kind: DeploMoveWorkloadKind!
    $workloadId: ID!
  ) {
    skipDeploMoveWorkload(id: $id, kind: $kind, workloadId: $workloadId) {
      ${STATUS_FIELDS}
    }
  }
`;

const POLL_MS = 2_000;

export function MoveProgress({ initial }: { initial: MoveView }) {
  const t = useTranslations("move.progress");
  const tc = useTranslations("common");
  const [status, setStatus] = React.useState(initial);
  const [retrying, startRetry] = React.useTransition();
  const { id, state } = status;
  const live = state !== "done" && state !== "cancelled";

  usePoll(
    async (signal) => {
      const res = await gqlAction<{ deploMoveStatus: MoveView | null }>(
        DEPLO_MOVE_STATUS,
        { id },
        undefined,
        { signal },
      );
      if (res.ok && res.data?.deploMoveStatus)
        setStatus(res.data.deploMoveStatus);
    },
    POLL_MS,
    { enabled: live, immediate: false, key: id },
  );

  function retry() {
    startRetry(async () => {
      const res = await gqlAction<{ retryDeploMove: MoveView }>(
        RETRY_DEPLO_MOVE,
        { id },
      );
      if (!res.ok) toast.error(res.error);
      else if (res.data) setStatus(res.data.retryDeploMove);
    });
  }

  async function cancel() {
    const res = await gqlAction<{ cancelDeploMove: MoveView }>(
      CANCEL_DEPLO_MOVE,
      { id },
    );
    if (res.ok && res.data) setStatus(res.data.cancelDeploMove);
    return res;
  }

  async function skip(w: MoveView["workloads"][number]) {
    const res = await gqlAction<{ skipDeploMoveWorkload: MoveView }>(
      SKIP_WORKLOAD,
      { id, kind: w.kind, workloadId: w.id },
    );
    if (res.ok && res.data) setStatus(res.data.skipDeploMoveWorkload);
    return res;
  }

  async function finishWithoutSource() {
    const res = await gqlAction<{ finishDeploMoveWithoutSource: MoveView }>(
      FINISH_WITHOUT_SOURCE,
      { id },
    );
    if (res.ok && res.data) setStatus(res.data.finishDeploMoveWithoutSource);
    return res;
  }

  const peer = <PeerLink url={status.peerUrl} />;

  return (
    <div className="space-y-6">
      <Stagger>
        <div className="text-center">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {t(`title.${state}`)}
          </h1>
          <p className="mt-1 text-sm text-balance text-muted-foreground">
            {t.rich(`lead.${state}`, { peer: () => peer })}{" "}
            <DocsLink topic="deplo.move" />
          </p>
        </div>

        {state !== "cancelled" && (
          <Steps status={status} onSkip={status.canSkip ? skip : undefined} />
        )}

        {status.error && state === "failed" && (
          <Note tone="destructive">{status.error}</Note>
        )}
        {status.error && (state === "cancelled" || state === "done") && (
          <Note tone="warning">{status.error}</Note>
        )}
        {state === "done" && status.unreadable > 0 && (
          <Note tone="warning">
            {t("unreadable", { count: status.unreadable })}
          </Note>
        )}

        {state === "done" && (
          <div className="space-y-2 text-center">
            <Button asChild>
              <Link href="/login">{t("signIn")}</Link>
            </Button>
            <p className="text-sm text-muted-foreground">
              {t.rich("useAccount", {
                peer: () => <PeerLink url={status.peerUrl} />,
              })}
            </p>
          </div>
        )}

        {state === "cancelled" && (
          <div className="flex justify-center">
            <Button asChild>
              {status.setupPath ? (
                <Link href={status.setupPath}>{t("setUp")}</Link>
              ) : (
                <Link href="/">{t("backToOverview")}</Link>
              )}
            </Button>
          </div>
        )}

        {(status.canCancel ||
          status.canRetry ||
          status.canFinishWithoutSource) && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {status.canCancel && (
              <ConfirmAction
                trigger={<Button variant="outline">{t("cancel")}</Button>}
                title={t("cancelTitle")}
                description={t("cancelBody")}
                consequence={
                  state === "connected" ||
                  (state === "failed" && status.rowsCopied === 0)
                    ? undefined
                    : t("cancelConsequence")
                }
                confirmLabel={t("cancel")}
                onConfirm={cancel}
              />
            )}
            {status.canFinishWithoutSource && (
              <ConfirmAction
                trigger={
                  <Button variant="outline">{t("finishWithout")}</Button>
                }
                title={t("finishWithoutTitle")}
                description={t.rich("finishWithoutBody", {
                  strong: (c) => <strong>{c}</strong>,
                })}
                consequence={t("finishWithoutConsequence")}
                confirmLabel={t("finish")}
                onConfirm={finishWithoutSource}
              />
            )}
            {status.canRetry && (
              <Button onClick={retry} disabled={retrying}>
                {retrying && <Spinner className="size-4" />}
                {tc("tryAgain")}
              </Button>
            )}
          </div>
        )}

        {status.needsAdminSignIn && (
          <p className="text-center text-sm text-muted-foreground">
            {t.rich("adminSignIn", {
              signIn: (c) => (
                <Link
                  href="/login"
                  className="font-medium text-foreground underline"
                >
                  {c}
                </Link>
              ),
              peer: () => <PeerLink url={status.peerUrl} />,
            })}
          </p>
        )}
      </Stagger>
    </div>
  );
}

type Workload = MoveView["workloads"][number];

function Steps({
  status,
  onSkip,
}: {
  status: MoveView;
  onSkip?: (w: Workload) => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("move.progress");
  const copied = status.workloads.filter((w) => w.state === "done");
  return (
    <ol className="divide-y divide-border rounded-xl border border-border bg-card">
      {status.steps.map((step) => (
        <li key={step.key} className="px-4 py-3">
          <div className="flex items-center gap-3 text-sm">
            <StepIcon state={step.state} />
            <span
              className={cn(
                "font-medium",
                step.state === "waiting" && "text-muted-foreground",
              )}
            >
              {t(`step.${step.key}`)}
            </span>
            {step.key === "deploy" && status.workloads.length > 0 && (
              <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                {t("copiedOf", {
                  copied: copied.length,
                  total: status.workloads.length,
                })}
              </span>
            )}
          </div>
          {step.key === "deploy" && status.workloads.length > 0 && (
            <ul className="mt-2 ml-7 space-y-1.5">
              {status.workloads.map((w) => (
                <WorkloadRow
                  key={`${w.kind}:${w.id}`}
                  workload={w}
                  onSkip={
                    onSkip && w.state === "failed" ? () => onSkip(w) : undefined
                  }
                />
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}

function WorkloadRow({
  workload: w,
  onSkip,
}: {
  workload: Workload;
  onSkip?: () => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("move.progress");
  const Icon = w.kind === "database" ? Database : Box;
  return (
    <li className="text-sm">
      <div className="flex items-center gap-2">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{w.name}</span>
        <span
          className={cn(
            "ml-auto flex shrink-0 items-center gap-1 text-xs",
            w.state === "done" && "text-success",
            w.state === "failed" && "text-destructive",
            w.state === "skipped" && "text-warning",
            (w.state === "waiting" || w.state === "copying") &&
              "text-muted-foreground",
          )}
        >
          {w.state === "copying" && <Spinner className="size-3" />}
          {t(`workload.${w.state}`)}
        </span>
        {onSkip && (
          <ConfirmAction
            trigger={
              <Button variant="link" size="sm" className="h-auto p-0 text-xs">
                {t("skip")}
              </Button>
            }
            title={t("skipTitle", { name: w.name })}
            description={t("skipBody")}
            consequence={t("skipConsequence")}
            confirmLabel={t("skip")}
            onConfirm={onSkip}
          />
        )}
      </div>
      {w.error && (
        <p
          className={cn(
            "mt-0.5 ml-5.5 text-xs",
            w.state === "failed" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {w.error}
        </p>
      )}
    </li>
  );
}

function StepIcon({ state }: { state: MoveStatusStepState }) {
  if (state === "running")
    return <Spinner className="size-4 shrink-0 text-primary" />;
  if (state === "done")
    return <CircleCheck className="size-4 shrink-0 text-success" />;
  if (state === "failed")
    return <CircleX className="size-4 shrink-0 text-destructive" />;
  return <CircleDashed className="size-4 shrink-0 text-muted-foreground" />;
}

function Note({
  tone,
  children,
}: {
  tone: "destructive" | "warning";
  children: React.ReactNode;
}) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-xl border p-3 text-sm",
        tone === "destructive"
          ? "border-destructive/40 bg-destructive-wash text-destructive"
          : "border-warning/40 bg-warning-wash text-warning",
      )}
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
