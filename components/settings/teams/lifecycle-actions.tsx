"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  CalendarClock,
  CirclePause,
  CirclePlay,
  Link2,
  Trash2,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import { PAY_URL_MAX } from "@/lib/types/team";
import { ConfirmAction } from "@/components/shared/confirm-action";
import type { InstanceTeamDTO } from "@/lib/data/team-lifecycle/list";
import { Badge } from "@/components/ui/badge";
import { useHasOrigin } from "@/components/teams/team-plan";
import { SuspendedBadge } from "@/components/teams/suspended-badge";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ReaderTime } from "@/components/shared/reader-time";

type Switch = { failed: { name: string }[] };

interface LifecycleTarget {
  kind: "team" | "app";
  id: string;
  name: string;
  slug: string;
  suspendedAt: string | null;
  suspendedPayUrl: string | null;
  closesAt: string | null;
}

const DOCS = {
  team: {
    arg: "teamId",
    suspend: "suspendTeam",
    reactivate: "reactivateTeam",
    close: "closeTeam",
    keep: "cancelTeamClosure",
    setPayUrl: "setTeamSuspensionPayUrl",
  },
  app: {
    arg: "appId",
    suspend: "suspendApp",
    reactivate: "reactivateApp",
    close: "closeApp",
    keep: "cancelAppClosure",
    setPayUrl: "setAppSuspensionPayUrl",
  },
} as const;

// Suspend, reactivate, close and keep, for a team or one of its Apps: the menu items and their dialogs.
export function useLifecycleActions(
  target: LifecycleTarget,
  graceDays: number,
  onDone: () => void,
  closeConsequence?: string,
): { items: React.ReactNode; dialogs: React.ReactNode } {
  const ta = useTranslations("teams.lifecycle.admin");
  const tk = useTranslations(
    target.kind === "team"
      ? "teams.lifecycle.admin"
      : "teams.lifecycle.admin.app",
  );
  const f = useFormats();
  const hasOrigin = useHasOrigin();
  const [dialog, setDialog] = React.useState<
    "suspend" | "reactivate" | "close" | "keep" | "payUrl" | null
  >(null);
  const [reason, setReason] = React.useState("");
  const [payUrl, setPayUrl] = React.useState("");
  const [closesAt, setClosesAt] = React.useState(0);
  const reasonId = React.useId();
  const payUrlId = React.useId();
  const doc = DOCS[target.kind];
  const names = { team: target.name, app: target.name };
  const closesOn = f.date(new Date(closesAt));
  const opener = (d: typeof dialog) => (open: boolean) =>
    setDialog(open ? d : null);

  async function run(
    field: string,
    o: { reason?: boolean; payUrl?: boolean; url?: boolean; result?: boolean },
  ) {
    const params = ["$id: ID!"];
    const args = [`${doc.arg}: $id`];
    const variables: Record<string, unknown> = { id: target.id };
    if (o.reason) {
      params.push("$reason: String");
      args.push("reason: $reason");
      variables.reason = reason || null;
    }
    if (o.payUrl) {
      params.push("$payUrl: String");
      args.push("payUrl: $payUrl");
      variables.payUrl = payUrl || null;
    }
    if (o.url) {
      params.push("$url: String");
      args.push("url: $url");
      variables.url = payUrl || null;
    }
    const res = await gqlAction<Record<string, Switch | undefined>>(
      `mutation (${params.join(", ")}) { ${field}(${args.join(", ")})${o.result ? " { failed { name } }" : ""} }`,
      variables,
    );
    const failed = (res.ok && res.data?.[field]?.failed) || [];
    if (failed.length)
      toast.warning(
        ta(field === doc.suspend ? "pendingStops" : "notStarted", {
          count: failed.length,
          names: failed.map((x) => x.name).join(", "),
        }),
      );
    onDone();
    return res;
  }

  const reasonField = (
    <div className="space-y-2">
      <Label htmlFor={reasonId}>{ta("reason")}</Label>
      <Input
        id={reasonId}
        value={reason}
        maxLength={200}
        placeholder={ta("reasonPlaceholder")}
        onChange={(e) => setReason(e.target.value)}
      />
    </div>
  );
  const payUrlField = (hint: string) => (
    <div className="space-y-2">
      <Label htmlFor={payUrlId}>{ta("payUrl")}</Label>
      <Input
        id={payUrlId}
        type="url"
        inputMode="url"
        value={payUrl}
        maxLength={PAY_URL_MAX}
        placeholder={ta("payUrlPlaceholder")}
        onChange={(e) => setPayUrl(e.target.value)}
      />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );

  const items = (
    <>
      {!target.suspendedAt && (
        <DropdownMenuItem
          onSelect={() => {
            setPayUrl("");
            setDialog("suspend");
          }}
        >
          <CirclePause className="size-4" />
          {ta("suspend")}
        </DropdownMenuItem>
      )}
      {target.suspendedAt && !target.closesAt && (
        <DropdownMenuItem onSelect={() => setDialog("reactivate")}>
          <CirclePlay className="size-4" />
          {ta("reactivate")}
        </DropdownMenuItem>
      )}
      {hasOrigin && target.suspendedAt && (
        <DropdownMenuItem
          onSelect={() => {
            setPayUrl(target.suspendedPayUrl ?? "");
            setDialog("payUrl");
          }}
        >
          <Link2 className="size-4" />
          {ta("changePayUrl")}
        </DropdownMenuItem>
      )}
      {target.closesAt && (
        <DropdownMenuItem onSelect={() => setDialog("keep")}>
          <Undo2 className="size-4" />
          {ta("cancelClose")}
        </DropdownMenuItem>
      )}
      {!target.closesAt && (
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            setClosesAt(Date.now() + graceDays * 86_400_000);
            setDialog("close");
          }}
        >
          <Trash2 className="size-4" />
          {tk("close")}
        </DropdownMenuItem>
      )}
    </>
  );

  const dialogs = (
    <>
      <ConfirmAction
        open={dialog === "suspend"}
        onOpenChange={opener("suspend")}
        title={tk("suspendTitle", names)}
        description={tk("suspendDescription")}
        confirmLabel={ta("suspend")}
        successMessage={tk("suspended")}
        extra={
          <div className="space-y-4">
            {reasonField}
            {hasOrigin && payUrlField(tk("payUrlHint"))}
          </div>
        }
        onConfirm={() =>
          run(doc.suspend, { reason: true, payUrl: true, result: true })
        }
      />
      <ConfirmAction
        open={dialog === "payUrl"}
        onOpenChange={opener("payUrl")}
        variant="default"
        title={tk("changePayUrlTitle", names)}
        description={tk("changePayUrlDescription")}
        confirmLabel={ta("savePayUrl")}
        successMessage={ta("payUrlSaved")}
        extra={payUrlField(tk("payUrlHint"))}
        onConfirm={() => run(doc.setPayUrl, { url: true })}
      />
      <ConfirmAction
        open={dialog === "reactivate"}
        onOpenChange={opener("reactivate")}
        variant="default"
        title={tk("reactivateTitle", names)}
        description={tk("reactivateDescription")}
        confirmLabel={ta("reactivate")}
        successMessage={tk("reactivated")}
        onConfirm={() => run(doc.reactivate, { result: true })}
      />
      <ConfirmAction
        open={dialog === "close"}
        onOpenChange={opener("close")}
        title={tk("closeTitle", names)}
        description={
          graceDays
            ? tk("closeDescription", { date: closesOn })
            : tk("closeNowDescription")
        }
        confirmLabel={tk("close")}
        confirmText={target.slug}
        consequence={closeConsequence}
        successMessage={tk("closing", { date: closesOn })}
        extra={target.suspendedAt ? undefined : reasonField}
        onConfirm={() => run(doc.close, { reason: true })}
      />
      <ConfirmAction
        open={dialog === "keep"}
        onOpenChange={opener("keep")}
        variant="default"
        title={tk("cancelCloseTitle", names)}
        description={tk("cancelCloseDescription")}
        confirmLabel={ta("cancelClose")}
        successMessage={tk("closeCancelled")}
        onConfirm={() => run(doc.keep, {})}
      />
    </>
  );
  return { items, dialogs };
}

export function StatusBadge({
  state,
}: {
  state: Pick<
    InstanceTeamDTO,
    | "suspendedAt"
    | "suspendedReason"
    | "closesAt"
    | "closureHeld"
    | "pendingStops"
  >;
}) {
  const t = useTranslations("teams.lifecycle.admin");
  const f = useFormats();
  const pending = t("pendingStops", { names: state.pendingStops.join(", ") });
  const held = state.closesAt !== null && state.closureHeld;
  const tip = [
    held && t("status.heldTip"),
    state.suspendedReason && t("reasonTip", { reason: state.suspendedReason }),
  ]
    .filter(Boolean)
    .join(" ");
  const badge = held ? (
    <SuspendedBadge label={t("status.held")} />
  ) : state.closesAt ? (
    <Badge variant="destructive" className="gap-1">
      <CalendarClock className="size-3" />
      <ReaderTime>
        {t("status.closing", { date: f.date(state.closesAt) })}
      </ReaderTime>
    </Badge>
  ) : state.suspendedAt ? (
    <SuspendedBadge label={t("status.suspended")} />
  ) : (
    <span className="text-muted-foreground">{t("status.active")}</span>
  );
  return (
    <span className="inline-flex items-center gap-1.5">
      {tip ? (
        <SimpleTooltip content={tip}>
          <span className="inline-flex">{badge}</span>
        </SimpleTooltip>
      ) : (
        badge
      )}
      {state.pendingStops.length > 0 && (
        <SimpleTooltip content={pending}>
          <TriangleAlert className="size-4 text-warning" aria-label={pending} />
        </SimpleTooltip>
      )}
    </span>
  );
}
