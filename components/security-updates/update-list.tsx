"use client";

import * as React from "react";
import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Collapse } from "@/components/shared/collapse";
import { Button } from "@/components/ui/button";
import { gqlAction } from "@/lib/graphql-client";
import type { UpdateGroup } from "@/lib/security-updates/group";
import { cn } from "@/lib/utils";
import { AdvisoryContext, AdvisoryList } from "./advisory-list";
import { fixLine } from "./fix-line";
import { IgnoreDialog } from "./ignore-dialog";
import { SecurityLevelBadge } from "./security-level";
import type { Subject, Update } from "./types";
import { ExpandChevron } from "@/components/motion/expand-chevron";

export function UpdateList({
  title,
  groups,
  manyServices,
  subject,
  canIgnore,
  onChanged,
}: {
  title: string;
  groups: UpdateGroup<Update>[];
  manyServices: boolean;
  subject: Subject;
  canIgnore: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("securityUpdates.list");
  const [ignoring, setIgnoring] = React.useState<UpdateGroup<Update> | null>(
    null,
  );
  const [pending, startTransition] = React.useTransition();
  if (groups.length === 0) return null;

  function stopIgnoring(g: UpdateGroup<Update>) {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($appId: ID, $databaseId: ID, $vulnIds: [ID!]!) {
           unignoreSecurityUpdate(appId: $appId, databaseId: $databaseId, vulnIds: $vulnIds)
         }`,
        {
          appId: subject.appId ?? null,
          databaseId: subject.databaseId ?? null,
          vulnIds: g.items.map((u) => u.vulnId),
        },
      );
      if (!res.ok) return void toast.error(res.error);
      onChanged();
    });
  }

  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium text-muted-foreground uppercase">
        {title}
      </h3>
      <ul className="divide-y divide-border rounded-md border border-border bg-card">
        {groups.map((g) => (
          <UpdateRow
            key={g.key}
            g={g}
            manyServices={manyServices}
            action={
              !canIgnore ? null : g.items.every((i) => i.ignored) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => stopIgnoring(g)}
                >
                  {t("stopIgnoring")}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setIgnoring(g)}
                >
                  {t("ignore")}
                </Button>
              )
            }
          />
        ))}
      </ul>
      {ignoring ? (
        <IgnoreDialog
          open
          onOpenChange={(o) => !o && setIgnoring(null)}
          subject={subject}
          packageName={
            ignoring.image
              ? ignoring.items[0].imageRef
              : ignoring.items[0].packageName
          }
          vulnIds={ignoring.items
            .filter((i) => !i.ignored)
            .map((i) => i.vulnId)}
          onDone={onChanged}
        />
      ) : null}
    </section>
  );
}

// One advisory opens straight on osv.dev; several, or an image's, open a list of their own.
function UpdateRow({
  g,
  manyServices,
  action,
}: {
  g: UpdateGroup<Update>;
  manyServices: boolean;
  action: React.ReactNode;
}) {
  const t = useTranslations("securityUpdates.list");
  const tf = useTranslations("securityUpdates.fix");
  const [open, setOpen] = React.useState(false);
  const u = g.items[0];
  const ignored = g.items.every((i) => i.ignored);
  const single = g.items.length === 1;
  const label = `${g.image ? u.imageRef : `${u.packageName} ${u.installedVersion}`}${g.fixedVersion ? ` -> ${g.fixedVersion}` : ""}`;
  const titleClass =
    "inline-flex max-w-full min-w-0 items-center gap-1 text-left font-mono text-xs underline-offset-2 hover:underline";

  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1.5 px-3 py-2.5">
      <SecurityLevelBadge level={g.level} />
      <div className="min-w-0 flex-1 text-sm">
        <p className="flex min-w-0 flex-wrap items-center gap-1">
          {single ? (
            <a
              href={u.osvUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={titleClass}
            >
              <span className="break-all">{label}</span>
              <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
            </a>
          ) : (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
              className={cn(titleClass, "cursor-pointer")}
            >
              <span className="break-all">{label}</span>
              <ExpandChevron
                down
                open={open}
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            </button>
          )}
          {manyServices && u.service ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("inService", { service: u.service })}
            </span>
          ) : null}
        </p>
        <p className="mt-1 text-muted-foreground">
          {ignored
            ? t(u.ignoreReason ? "ignoredUntilReason" : "ignoredUntil", {
                date: u.ignoredUntil?.slice(0, 10) ?? "",
                name: u.ignoredBy ?? "",
                reason: u.ignoreReason ?? "",
              })
            : fixLine(tf, {
                fix: g.fix,
                ecosystem: u.ecosystem,
                packageName: u.packageName,
                installedVersion: u.installedVersion,
                fixedVersion: g.fixedVersion,
                newerTag: u.newerTag,
                newerUnreadable: u.newerUnreadable,
                flaws: g.items.length,
                via: u.via,
                direct: u.direct,
              })}
          {!g.image && !single
            ? ` · ${t("advisories", { count: g.items.length })}`
            : ""}
        </p>
        {single ? (
          <div className="mt-1">
            <AdvisoryContext u={u} />
          </div>
        ) : (
          <Collapse open={open} className="pt-2.5">
            <AdvisoryList updates={g.items} byPackage={g.image} />
          </Collapse>
        )}
      </div>
      <div className="flex w-full shrink-0 justify-end gap-1 sm:w-auto sm:flex-col sm:items-end">
        {action}
      </div>
    </li>
  );
}
