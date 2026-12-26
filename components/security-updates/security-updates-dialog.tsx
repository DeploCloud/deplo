"use client";

import * as React from "react";
import { CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DocsLink } from "@/components/ui/docs-link";
import { useRouter } from "@/lib/nav";
import { gql } from "@/lib/graphql-client";
import { groupUpdates } from "@/lib/security-updates/group";
import { UNREADABLE } from "./fix-line";
import type { Answer } from "./types";
import { UpdateList } from "./update-list";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

const QUERY = /* GraphQL */ `
  query ($appId: ID, $databaseId: ID) {
    securityUpdates(appId: $appId, databaseId: $databaseId) {
      checkedAt
      checking
      unreadable
      updates {
        vulnId
        cve
        level
        cvss
        epss
        conditional
        summary
        ecosystem
        packageName
        installedVersion
        fixedVersion
        fix
        actionable: counted
        ignored
        ignoredUntil
        ignoreReason
        ignoredBy
        service
        imageRef
        newerTag
        newerUnreadable
        via
        direct
        osvUrl
      }
    }
  }
`;

export function SecurityUpdatesDialog({
  open,
  onOpenChange,
  appId,
  databaseId,
  name,
  canIgnore = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appId?: string;
  databaseId?: string;
  name: string;
  canIgnore?: boolean;
}) {
  const t = useTranslations("securityUpdates.dialog");
  const tu = useTranslations("securityUpdates.unreadable");
  const f = useFormats();
  const tc = useTranslations("common");
  const router = useRouter();
  const [answer, setAnswer] = React.useState<Answer | null | undefined>(
    undefined,
  );
  const [error, setError] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);

  React.useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    gql<{ securityUpdates: Answer | null }>(
      QUERY,
      { appId: appId ?? null, databaseId: databaseId ?? null },
      ctrl.signal,
    )
      .then((d) => {
        setError(null);
        setAnswer(d.securityUpdates);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      });
    return () => ctrl.abort();
  }, [open, appId, databaseId, version]);

  const changed = () => {
    setVersion((v) => v + 1);
    router.refresh();
  };
  const groups = groupUpdates(answer?.updates ?? []);
  const isIgnored = (g: (typeof groups)[number]) =>
    g.items.every((u) => u.ignored);
  const toApply = groups.filter((g) => g.actionable && !isIgnored(g));
  // The newer build was read and still has it.
  const waiting = groups.filter(
    (g) => g.fix === "upstream" && !g.actionable && !isIgnored(g),
  );
  // Installed for the build only: never runs, so never counted.
  const buildOnly = groups.filter(
    (g) => g.fix === "build_only" && !isIgnored(g),
  );
  // Important ones, and newer builds still being read: listed, never counted.
  const lessUrgent = groups.filter(
    (g) =>
      !g.actionable &&
      g.fix !== "upstream" &&
      g.fix !== "build_only" &&
      !isIgnored(g),
  );
  const ignored = groups.filter(isIgnored);
  // The service is worth naming only when the app runs more than one.
  const manyServices = new Set(answer?.updates.map((u) => u.service)).size > 1;
  const list = {
    manyServices,
    subject: { appId, databaseId },
    canIgnore,
    onChanged: changed,
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              name,
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="security.updates" />
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : answer === undefined ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-4" />
            {tc("loading")}
          </div>
        ) : answer === null ? (
          <p className="text-sm text-muted-foreground">{t("off")}</p>
        ) : (
          <div className="max-h-[60vh] space-y-4 overflow-y-auto">
            {answer.checking ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner className="size-4" />
                {t("checking")}
              </div>
            ) : null}
            {answer.unreadable.map((u) => (
              <p key={u} className="text-sm text-muted-foreground">
                {tu(UNREADABLE[u] ?? "failed")}
              </p>
            ))}
            {groups.length === 0 ? (
              answer.checking ? null : (
                <div className="flex items-center gap-2 text-sm text-[var(--success)]">
                  <CircleCheck className="size-4" />
                  {answer.checkedAt
                    ? t("upToDate", { ago: f.timeAgo(answer.checkedAt) })
                    : t("notChecked")}
                </div>
              )
            ) : (
              <>
                <UpdateList title={t("toApply")} groups={toApply} {...list} />
                <UpdateList title={t("waiting")} groups={waiting} {...list} />
                <UpdateList
                  title={t("lessUrgent")}
                  groups={lessUrgent}
                  {...list}
                />
                <UpdateList
                  title={t("buildOnly")}
                  groups={buildOnly}
                  {...list}
                />
                <UpdateList
                  title={t("ignored", { count: ignored.length })}
                  groups={ignored}
                  {...list}
                />
                <p className="text-xs text-muted-foreground">
                  {answer.checkedAt
                    ? t("checked", { ago: f.timeAgo(answer.checkedAt) })
                    : t("someNotChecked")}
                </p>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
