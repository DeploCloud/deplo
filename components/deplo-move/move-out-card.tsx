"use client";

import * as React from "react";
import { ArrowUpFromLine } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { CopyButton } from "@/components/shared/copy-button";
import { usePoll } from "@/components/shared/use-poll";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { gqlAction } from "@/lib/graphql-client";
import { useRouter } from "@/lib/nav";
import type { SourceMoveStatus } from "@/lib/data/deplo-move/source";
import { PeerLink } from "./peer-link";
import { Spinner } from "@/components/ui/spinner";

const SOURCE_MOVE = /* GraphQL */ `
  query SourceMove {
    sourceMove {
      id
      state
      peerUrl
      expiresAt
      startedBy
      createdAt
      finishedAt
    }
  }
`;

const CREATE_MOVE_CODE = /* GraphQL */ `
  mutation CreateMoveCode {
    createMoveCode {
      code
      expiresAt
    }
  }
`;

const CANCEL_MOVE_CODE = /* GraphQL */ `
  mutation CancelMoveCode {
    cancelMoveCode
  }
`;

const POLL_MS = 3_000;

export function MoveOutCard({
  initial,
  incoming,
}: {
  initial: SourceMoveStatus | null;
  // A move INTO this Deplo is under way, so this one cannot leave.
  incoming: boolean;
}) {
  const t = useTranslations("move.out");
  const tc = useTranslations("common");
  const router = useRouter();
  const [status, setStatus] = React.useState(initial);
  const [code, setCode] = React.useState<string | null>(null);
  const [creating, startCreating] = React.useTransition();
  const state = status?.state ?? null;

  const refetch = React.useCallback(async (signal?: AbortSignal) => {
    const res = await gqlAction<{ sourceMove: SourceMoveStatus | null }>(
      SOURCE_MOVE,
      undefined,
      undefined,
      { signal },
    );
    if (res.ok) setStatus(res.data?.sourceMove ?? null);
  }, []);

  // Nothing here pauses for a copy, so only this card follows it.
  usePoll(refetch, POLL_MS, {
    enabled: Boolean(state) && state !== "done",
    immediate: false,
  });

  function create() {
    startCreating(async () => {
      const res = await gqlAction<{
        createMoveCode: { code: string; expiresAt: string };
      }>(CREATE_MOVE_CODE);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setCode(res.data?.createMoveCode.code ?? null);
      await refetch();
    });
  }

  async function cancel() {
    const res = await gqlAction(CANCEL_MOVE_CODE);
    if (res.ok) {
      setCode(null);
      setStatus(null);
      router.refresh();
    }
    return res;
  }

  // The code is no use once a new Deplo has bound it.
  const shownCode = state === "armed" ? code : null;
  const cancellable =
    state === "armed" || state === "bound" || state === "copying";
  const canCreate =
    !incoming &&
    (state === null || state === "done" || (state === "armed" && !shownCode));

  return (
    <Card>
      <SettingItem
        icon={ArrowUpFromLine}
        title={t("title")}
        info={t("info")}
        docs="deplo.move"
        description={
          <OutStatus
            status={status}
            hasCode={!!shownCode}
            incoming={incoming}
          />
        }
        control={
          (canCreate || cancellable) && (
            <>
              {canCreate && (
                <Button size="sm" onClick={create} disabled={creating}>
                  {creating && <Spinner className="size-4" />}
                  {state === "done" ? t("createAgain") : t("create")}
                </Button>
              )}
              {cancellable && (
                <ConfirmAction
                  trigger={
                    <Button size="sm" variant="outline">
                      {tc("cancel")}
                    </Button>
                  }
                  title={
                    state === "armed"
                      ? t("cancelCodeTitle")
                      : t("cancelCopyTitle")
                  }
                  description={
                    state === "armed"
                      ? t("cancelCodeBody")
                      : t("cancelCopyBody")
                  }
                  consequence={
                    state === "armed" ? undefined : t("cancelCopyConsequence")
                  }
                  confirmLabel={
                    state === "armed" ? t("cancelCode") : t("cancelCopy")
                  }
                  successMessage={
                    state === "armed" ? t("codeCancelled") : t("copyCancelled")
                  }
                  onConfirm={cancel}
                />
              )}
            </>
          )
        }
      >
        {shownCode && (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2">
            <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
              {shownCode}
            </code>
            <CopyButton value={shownCode} />
          </div>
        )}
      </SettingItem>
    </Card>
  );
}

function OutStatus({
  status,
  hasCode,
  incoming,
}: {
  status: SourceMoveStatus | null;
  hasCode: boolean;
  incoming: boolean;
}) {
  const t = useTranslations("move.out.status");
  if (!status) return <>{incoming ? t("incoming") : t("idle")}</>;
  const peer = status.peerUrl ? (
    <PeerLink url={status.peerUrl} />
  ) : (
    t("anotherMachine")
  );
  switch (status.state) {
    case "armed":
      return (
        <>
          {hasCode ? t("shownOnce") : t("waiting")}{" "}
          {status.expiresAt && <Expiry at={status.expiresAt} />}
        </>
      );
    case "bound":
    case "copying":
    case "done":
      return <>{t.rich(status.state, { peer: () => peer })}</>;
  }
}

function Expiry({ at }: { at: string }) {
  const t = useTranslations("move.out.status");
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const minutes = Math.ceil((Date.parse(at) - now) / 60_000);
  return (
    <span suppressHydrationWarning>
      {minutes > 0 ? t("expiresIn", { minutes }) : t("expired")}
    </span>
  );
}
