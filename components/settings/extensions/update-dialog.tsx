"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  Clock,
  Database,
  FileText,
  Minus,
  MousePointerClick,
  Users,
  Webhook,
} from "lucide-react";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { WarningNotice } from "@/components/shared/warning-notice";
import { useLastShown } from "@/components/shared/use-last-shown";
import type { StagedPackage } from "@/lib/data/extension-packages";
import type {
  DbChange,
  ManifestChanges,
  UserPermissionChange,
} from "@/lib/extensions/manifest-diff";
import { plainSentences } from "@/lib/extensions/plain";
import type { ActionResult } from "@/lib/result";
import { missingSettings } from "./settings-fields";
import { UserPermissionRow, UserPermissionScope } from "./install-dialog";
import {
  DetailsToggle,
  PermissionRows,
  PlainList,
  PlainRow,
  plainText,
} from "./plain-permissions";

const isEmpty = (c: ManifestChanges) =>
  Object.values(c).every((list) => list.length === 0);

/** An update always asks, with what it adds and removes; until confirmed the installed version keeps running. */
export function UpdateDialog({
  staged,
  onClose,
  onUpdate,
}: {
  staged: StagedPackage | null;
  onClose: () => void;
  onUpdate: (p: StagedPackage) => Promise<ActionResult<unknown>>;
}) {
  const tu = useTranslations("platform.extensions.update");
  const shown = useLastShown(staged?.update ? staged : null);
  return (
    <ConfirmAction
      open={staged?.update != null}
      onOpenChange={(v) => !v && onClose()}
      variant="default"
      title={shown ? tu("title", { name: shown.name }) : ""}
      description={
        shown?.update
          ? tu("versions", {
              from: shown.update.fromVersion,
              to: shown.version,
              author: shown.author.name,
            })
          : ""
      }
      confirmLabel={tu("confirm")}
      successMessage={
        shown
          ? tu("done", { name: shown.name, version: shown.version })
          : undefined
      }
      extra={shown?.update && <UpdateDetails staged={shown} />}
      onConfirm={() => onUpdate(shown!)}
    />
  );
}

export function UpdateDetails({ staged }: { staged: StagedPackage }) {
  const ti = useTranslations("platform.extensions.install");
  const tu = useTranslations("platform.extensions.update");
  const tp = useTranslations("platform.extensions.plain");
  const [details, setDetails] = React.useState(false);
  const { diff, fromVersion } = staged.update!;
  const added = !isEmpty(diff.added);
  const changed = diff.changed.length > 0 || diff.quotaMb !== null;
  const missing = missingSettings(staged.settings);
  const removed = !isEmpty(diff.removed);
  // Every added catalog permission asks for more, and the function permissions the diff names.
  const labels = new Map(
    [...diff.added.userPermissions, ...diff.changed.map((c) => c.after)].map(
      (u) => [u.name, u.label],
    ),
  );
  const asking = [
    ...plainSentences(diff.added.permissions).map(
      plainText(tp, staged.settingLabels),
    ),
    ...diff.added.webhooks.map((w) => tu("webhook", { label: w.label })),
    ...diff.asksMoreFor.map((n) => labels.get(n) ?? n),
  ];
  const toggle = (
    <DetailsToggle open={details} onToggle={() => setDetails((d) => !d)} />
  );
  return (
    <div className="space-y-4">
      {!staged.verified && (
        <WarningNotice title={ti("unverifiedTitle")}>
          <span className="text-balance">{tu("unverifiedBody")}</span>
        </WarningNotice>
      )}
      {diff.asksMore ? (
        <WarningNotice title={tu("asksMoreTitle")}>
          {asking.length > 0 && (
            <>
              <span className="block">{tu("asksMoreBecause")}</span>
              {/* Spans, not a list: the notice puts its body in a <p>. */}
              {asking.map((text) => (
                <span key={text} className="flex gap-2 text-foreground">
                  <span aria-hidden>•</span>
                  <span className="text-balance">{text}</span>
                </span>
              ))}
            </>
          )}
          <span className="mt-1 block text-balance">
            {tu("asksMoreBody", { from: fromVersion })}
          </span>
        </WarningNotice>
      ) : (
        <p className="text-sm text-balance text-muted-foreground">
          {tu(
            missing.length || diff.quotaMb
              ? "asksMoreBody"
              : added || changed || removed
                ? "nothingMore"
                : "onlyCode",
            { from: fromVersion },
          )}
        </p>
      )}
      {missing.length > 0 && (
        <WarningNotice title={tu("settingsTitle")}>
          <span className="text-balance">
            {tu("settingsBody", {
              labels: missing.map((s) => s.label).join(", "),
            })}
          </span>
        </WarningNotice>
      )}
      {added && (
        <ChangeList
          title={tu("added")}
          changes={diff.added}
          staged={staged}
          details={details}
          toggle={toggle}
        />
      )}
      {changed && (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-medium">{tu("changed")}</p>
            {!added && toggle}
          </div>
          <PlainList>
            {diff.changed.map((c) => (
              <ChangedRow key={c.after.name} change={c} details={details} />
            ))}
            {diff.quotaMb && (
              <PlainRow
                icon={Database}
                details={details}
                detail="storage.quotaMb"
              >
                {tu("quota", diff.quotaMb)}
              </PlainRow>
            )}
          </PlainList>
        </div>
      )}
      {removed && (
        <ChangeList
          title={tu("removed")}
          changes={diff.removed}
          staged={staged}
          details={details}
          removed
          toggle={!added && !changed && toggle}
        />
      )}
    </div>
  );
}

function ChangedRow({
  change: { before, after },
  details,
}: {
  change: UserPermissionChange;
  details: boolean;
}) {
  const tu = useTranslations("platform.extensions.update");
  const scope =
    before.reach !== after.reach || before.roles.join() !== after.roles.join();
  return (
    <PlainRow icon={Users} details={details} detail={after.name}>
      <span className="block">{after.label}</span>
      <span className="block text-xs text-muted-foreground">
        {before.label !== after.label && (
          <span className="block">
            {tu("wasLabel", { label: before.label })}
          </span>
        )}
        {scope && (
          <>
            <span className="block">
              {tu("before")} <UserPermissionScope p={before} />
            </span>
            <span className="block">
              {tu("now")} <UserPermissionScope p={after} />
            </span>
          </>
        )}
      </span>
    </PlainRow>
  );
}

function ChangeList({
  title,
  changes: c,
  staged,
  details,
  removed = false,
  toggle,
}: {
  title: string;
  changes: ManifestChanges;
  staged: StagedPackage;
  details: boolean;
  removed?: boolean;
  toggle?: React.ReactNode;
}) {
  const tu = useTranslations("platform.extensions.update");
  const gone = removed ? Minus : undefined;
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium">{title}</p>
        {toggle}
      </div>
      <PlainList>
        {[false, true].map((destinations) => (
          <PermissionRows
            key={String(destinations)}
            permissions={c.permissions}
            settingLabels={staged.settingLabels}
            destinations={destinations}
            details={details}
            icon={gone}
          />
        ))}
        {c.userPermissions.map((p) => (
          <UserPermissionRow
            key={p.name}
            p={p}
            details={details}
            removed={removed}
          />
        ))}
        {c.functions.map((f) => (
          <PlainRow
            key={f.name}
            icon={gone ?? MousePointerClick}
            details={details}
            detail={[f.permission, f.resource].filter(Boolean).join(" · ")}
          >
            {tu("function", { name: f.name })}
          </PlainRow>
        ))}
        {c.schedules.map((s) => (
          <PlainRow
            key={`${s.id} ${s.cron}`}
            icon={gone ?? Clock}
            details={details}
            detail={s.cron}
          >
            {tu("schedule", { id: s.id })}
          </PlainRow>
        ))}
        {c.pages.map((p) => (
          <PlainRow
            key={`${p.path} ${p.title}`}
            icon={gone ?? FileText}
            details={details}
            detail={p.path}
          >
            {tu("page", { title: p.title })}
          </PlainRow>
        ))}
        {c.webhooks.map((w) => (
          <PlainRow
            key={w.id}
            icon={gone ?? Webhook}
            details={details}
            detail={w.id}
          >
            {tu("webhook", { label: w.label })}
          </PlainRow>
        ))}
        {c.db.map((d) => (
          <PlainRow
            key={dbKey(d)}
            icon={Database}
            details={details}
            detail={dbKey(d)}
          >
            {tu(`db.${d.kind}`, {
              table: d.table,
              column: "column" in d ? d.column : "",
            })}
          </PlainRow>
        ))}
      </PlainList>
    </div>
  );
}

const dbKey = (d: DbChange) =>
  d.kind === "table"
    ? d.table
    : d.kind === "index"
      ? `${d.table} (${d.columns.join(", ")})`
      : `${d.table}.${d.column}`;
