"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { RotateCcwClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DocsLink } from "@/components/ui/docs-link";
import { DisabledTip, SimpleTooltip } from "@/components/ui/tooltip";
import Link from "@/components/ui/link";
import {
  CapabilityTip,
  useAppCan,
  useAppReadOnly,
} from "@/components/apps/app-capabilities";
import { CompactLabel } from "@/components/shared/compact-label";
import { gqlAction } from "@/lib/graphql-client";
import { deploymentTitle } from "@/lib/deploy/redeploy-message";

export function RollbackDialog({
  open,
  onOpenChange,
  id,
  appSlug,
  commitSha,
  commitMessage,
  rebuild = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  id: string;
  appSlug: string;
  commitSha?: string;
  commitMessage?: string;
  rebuild?: boolean;
}) {
  const t = useTranslations("app.rollback");
  const titles = useTranslations("deployments.titles");
  const router = useRouter();
  const commit = commitSha ? (
    <>
      <span className="font-mono">{commitSha.slice(0, 7)}</span>
      {commitMessage
        ? ` ${deploymentTitle(titles, { commitMessage, commitSha })}`
        : ""}
    </>
  ) : null;

  async function rollback() {
    const res = await gqlAction<
      { rollbackDeployment: { id: string | null } | null },
      { id: string | null } | null
    >(
      `mutation ($deploymentId: ID!) { rollbackDeployment(deploymentId: $deploymentId) { id } }`,
      { deploymentId: id },
      (d) => d.rollbackDeployment,
    );
    if (res.ok) {
      if (res.data?.id)
        router.push(`/apps/${appSlug}/deployments/${res.data.id}`);
      else router.refresh();
    }
    return res;
  }

  return (
    <ConfirmAction
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={
        rebuild ? (
          <>
            {t.rich("rebuild", {
              commit: () => commit,
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="releases.rollbacks" />
          </>
        ) : (
          <>
            {t.rich("instant", {
              commit: () => commit && <> ({commit})</>,
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="releases.rollbacks" />
          </>
        )
      }
      confirmLabel={t("button")}
      successMessage={t("started")}
      onConfirm={rollback}
    />
  );
}

export function RollbackButton({
  id,
  appSlug,
  commitSha,
  commitMessage,
  can,
  rebuild = false,
}: {
  id: string;
  appSlug: string;
  commitSha?: string;
  commitMessage?: string;
  can: boolean;
  rebuild?: boolean;
}) {
  const t = useTranslations("app.rollback");
  const [open, setOpen] = React.useState(false);

  if (!can) {
    return (
      <CapabilityTip cap="rollback_apps">
        <Button variant="outline" size="sm" disabled>
          <RotateCcwClock className="size-4" />
          <CompactLabel>{t("button")}</CompactLabel>
        </Button>
      </CapabilityTip>
    );
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <RotateCcwClock className="size-4" />
        <CompactLabel>{t("button")}</CompactLabel>
      </Button>
      <RollbackDialog
        open={open}
        onOpenChange={setOpen}
        id={id}
        appSlug={appSlug}
        commitSha={commitSha}
        commitMessage={commitMessage}
        rebuild={rebuild}
      />
    </>
  );
}

export type RollbackTarget = {
  id: string;
  commitSha: string;
  commitMessage: string;
  rebuild: boolean;
} | null;

export function AppRollbackButton({
  slug,
  target,
}: {
  slug: string;
  target: RollbackTarget;
}) {
  const t = useTranslations("app.rollback");
  const canRollback = useAppCan("rollback_apps");
  const canBackups = useAppCan("manage_backups");
  const readOnly = useAppReadOnly();

  if (readOnly) return null;
  if (target)
    return (
      <RollbackButton
        id={target.id}
        appSlug={slug}
        commitSha={target.commitSha}
        commitMessage={target.commitMessage}
        rebuild={target.rebuild}
        can={canRollback}
      />
    );

  // Nothing left to go back to: a backup is the only way back.
  const label = (
    <>
      <RotateCcwClock className="size-4" />
      <CompactLabel>{t("button")}</CompactLabel>
    </>
  );
  if (!canBackups)
    return (
      <DisabledTip content={t("nothingKept")}>
        <Button variant="outline" size="sm" disabled>
          {label}
        </Button>
      </DisabledTip>
    );
  return (
    <SimpleTooltip content={t("restoreInstead")}>
      <Button variant="outline" size="sm" asChild>
        <Link href={`/apps/${slug}/backups`}>{label}</Link>
      </Button>
    </SimpleTooltip>
  );
}

// The header's Rollback inside the App menu, where a phone keeps it.
export function AppRollbackMenuItem({
  slug,
  target,
  onOpen,
}: {
  slug: string;
  target: RollbackTarget;
  onOpen: () => void;
}) {
  const t = useTranslations("app.rollback");
  const canRollback = useAppCan("rollback_apps");
  const canBackups = useAppCan("manage_backups");
  const icon = <RotateCcwClock className="size-4" />;

  if (target && canRollback)
    return (
      <DropdownMenuItem className="md:hidden" onSelect={onOpen}>
        {icon}
        {t("button")}
      </DropdownMenuItem>
    );
  if (!target && canBackups)
    return (
      <DropdownMenuItem className="md:hidden" asChild>
        <Link href={`/apps/${slug}/backups`}>
          {icon}
          {t("restore")}
        </Link>
      </DropdownMenuItem>
    );
  return (
    <DropdownMenuItem className="md:hidden" disabled>
      {icon}
      {t("button")}
    </DropdownMenuItem>
  );
}
