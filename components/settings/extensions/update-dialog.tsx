"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  Clock,
  Database,
  FileText,
  Minus,
  MousePointerClick,
} from "lucide-react";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { WarningNotice } from "@/components/shared/warning-notice";
import { useLastShown } from "@/components/shared/use-last-shown";
import type { StagedPackage } from "@/lib/data/extension-packages";
import type { DbChange, ManifestChanges } from "@/lib/extensions/manifest-diff";
import type { ActionResult } from "@/lib/result";
import { UserPermissionRow } from "./install-dialog";
import {
  DetailsToggle,
  PermissionRows,
  PlainList,
  PlainRow,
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
  const [details, setDetails] = React.useState(false);
  const { diff, fromVersion } = staged.update!;
  const added = !isEmpty(diff.added);
  const removed = !isEmpty(diff.removed);
  return (
    <div className="space-y-4">
      {!staged.verified && (
        <WarningNotice title={ti("unverifiedTitle")}>
          <span className="text-balance">{tu("unverifiedBody")}</span>
        </WarningNotice>
      )}
      {diff.asksMore ? (
        <WarningNotice title={tu("asksMoreTitle")}>
          <span className="text-balance">
            {tu("asksMoreBody", { from: fromVersion })}
          </span>
        </WarningNotice>
      ) : (
        <p className="text-sm text-balance text-muted-foreground">
          {tu(added || removed ? "nothingMore" : "onlyCode", {
            from: fromVersion,
          })}
        </p>
      )}
      {added && (
        <ChangeList
          title={tu("added")}
          changes={diff.added}
          staged={staged}
          details={details}
          toggle={
            <DetailsToggle
              open={details}
              onToggle={() => setDetails((d) => !d)}
            />
          }
        />
      )}
      {removed && (
        <ChangeList
          title={tu("removed")}
          changes={diff.removed}
          staged={staged}
          details={details}
          removed
          toggle={
            !added && (
              <DetailsToggle
                open={details}
                onToggle={() => setDetails((d) => !d)}
              />
            )
          }
        />
      )}
    </div>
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
            key={`${f.name} ${f.permission}`}
            icon={gone ?? MousePointerClick}
            details={details}
            detail={f.permission}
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
