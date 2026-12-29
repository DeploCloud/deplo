"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  KeyRound,
  Logs,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useDialogTarget } from "@/components/shared/use-dialog-target";
import { S3KeyFields } from "@/components/storage/destination-fields";
import { DocsLink } from "@/components/ui/docs-link";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  DestinationTestLogDialog,
  S3_TEST_REPORT_FIELDS,
  type S3TestReportView,
} from "@/components/storage/destination-test-log-dialog";
import {
  downloadRecoveryKey,
  RecoveryKeyNudge,
} from "@/components/storage/recovery-key";
import { useOptimisticRow } from "@/components/shared/optimistic-list";
import { gql, gqlAction } from "@/lib/graphql-client";

export interface DestinationCardView {
  id: string;
  name: string;
  kind: "s3" | "server";
  where: string;
  status: "connected" | "error" | "unverified";
  createdAt: string;
  lastTestAt: string | null;
  lastTestError: string | null;
  provider: string | null;
  endpoint: string | null;
  region: string | null;
  bucket: string | null;
  accessKeyMasked: string | null;
  serverName: string | null;
  resolvedPath: string | null;
  encrypted: boolean;
  freeBytes: number | null;
  totalBytes: number | null;
  storedBytes: number;
  storedCount: number;
  recoveryKeySavedAt: string | null;
}

export const PROVIDER_LABEL: Record<string, string> = {
  aws: "Amazon S3",
  "cloudflare-r2": "Cloudflare R2",
  "backblaze-b2": "Backblaze B2",
  digitalocean: "DigitalOcean Spaces",
  wasabi: "Wasabi",
  minio: "MinIO",
};

interface RemovalImpact {
  schedules: number;
  runs: number;
  artifacts: number;
}

export function firstLine(text: string): string {
  return text.split("\n")[0]?.trim() ?? "";
}

export function useDestinationActions({
  dest,
  canManage,
}: {
  dest: DestinationCardView;
  canManage: boolean;
}): {
  pending: boolean;
  test: () => void;
  saveRecoveryKey: () => void;
  openLog: () => void;
  menu: React.ReactNode;
  dialogs: React.ReactNode;
} {
  const t = useTranslations("backups.destination");
  const tk = useTranslations("backups.recoveryKey");
  const ta = useTranslations("backups.actions");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const edit = useDialogTarget<true>();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const { hide, restore } = useOptimisticRow(dest.id);
  const [impact, setImpact] = React.useState<RemovalImpact | null>(null);
  const [alsoDeleteFiles, setAlsoDeleteFiles] = React.useState(false);
  const [logOpen, setLogOpen] = React.useState(false);
  const isServer = dest.kind === "server";
  const encrypted = dest.encrypted;

  const test = React.useCallback(() => {
    startTransition(async () => {
      try {
        const data = await gql<{
          testDestination: { report: S3TestReportView };
        }>(
          `mutation ($id: ID!) { testDestination(id: $id) { report { ${S3_TEST_REPORT_FIELDS} } } }`,
          { id: dest.id },
        );
        const report = data.testDestination.report;
        router.refresh();
        if (report.ok) {
          toast.success(
            report.serverName
              ? t("reachableFrom", {
                  name: dest.name,
                  server: report.serverName,
                })
              : t("reachable", { name: dest.name }),
          );
          return;
        }
        toast.error(firstLine(report.error) || t("unreachable"), {
          description: t("openLogHint"),
          action: { label: t("openLog"), onClick: () => setLogOpen(true) },
        });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t("testFailed"));
      }
    });
  }, [dest.id, dest.name, router, t]);

  const saveRecoveryKey = React.useCallback(() => {
    startTransition(async () => {
      if (await downloadRecoveryKey(dest.id, tk)) router.refresh();
    });
  }, [dest.id, router, tk]);

  function onConfirmOpenChange(next: boolean) {
    if (!next) {
      setImpact(null);
      setAlsoDeleteFiles(false);
    }
    setConfirmOpen(next);
  }

  React.useEffect(() => {
    if (!confirmOpen) return;
    let cancelled = false;
    gql<{ destinationRemovalImpact: RemovalImpact }>(
      `query ($id: ID!) {
        destinationRemovalImpact(id: $id) { schedules runs artifacts }
      }`,
      { id: dest.id },
    )
      .then((d) => {
        if (!cancelled) setImpact(d.destinationRemovalImpact);
      })
      .catch(() => {
        if (!cancelled) setImpact(null);
      });
    return () => {
      cancelled = true;
    };
  }, [confirmOpen, dest.id]);

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t("menu")}>
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem
          disabled={!canManage}
          onSelect={() => edit.show(true)}
        >
          <Pencil className="size-4" />
          {ta("edit")}
        </DropdownMenuItem>
        <SimpleTooltip content={t("testTip")} side="left">
          <DropdownMenuItem onClick={test} disabled={pending || !canManage}>
            <PlugZap className="size-4" />
            {t("test")}
          </DropdownMenuItem>
        </SimpleTooltip>
        <SimpleTooltip content={t("logTip")} side="left">
          <DropdownMenuItem
            disabled={!canManage}
            onSelect={() => setLogOpen(true)}
          >
            <Logs className="size-4" />
            {t("log")}
          </DropdownMenuItem>
        </SimpleTooltip>
        {encrypted && (
          <SimpleTooltip content={t("keyTip")} side="left">
            <DropdownMenuItem
              onClick={saveRecoveryKey}
              disabled={pending || !canManage}
            >
              <KeyRound className="size-4" />
              {t("downloadKey")}
            </DropdownMenuItem>
          </SimpleTooltip>
        )}
        <DropdownMenuSeparator />
        <SimpleTooltip content={t("removeTip")} side="left">
          <DropdownMenuItem
            variant="destructive"
            disabled={!canManage}
            onSelect={() => setConfirmOpen(true)}
          >
            <Trash2 className="size-4" />
            {tc("remove")}
          </DropdownMenuItem>
        </SimpleTooltip>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const dialogs = (
    <>
      <EditDestinationDialog
        key={edit.key}
        dest={dest}
        open={edit.open}
        onOpenChange={edit.onOpenChange}
      />

      <DestinationTestLogDialog
        open={logOpen}
        onOpenChange={setLogOpen}
        destinationId={dest.id}
        destinationName={dest.name}
        onTested={() => router.refresh()}
      />

      <ConfirmAction
        open={confirmOpen}
        onOpenChange={onConfirmOpenChange}
        title={t("removeTitle")}
        description={
          <>
            {impact && (impact.schedules > 0 || impact.runs > 0)
              ? t.rich("removeCounted", {
                  name: dest.name,
                  schedules: impact.schedules,
                  runs: impact.runs,
                  strong: (c) => <strong>{c}</strong>,
                })
              : t.rich("removeAll", {
                  name: dest.name,
                  strong: (c) => <strong>{c}</strong>,
                })}{" "}
            {!alsoDeleteFiles &&
              (isServer ? t("filesStayServer") : t("filesStayBucket"))}{" "}
            {!alsoDeleteFiles && encrypted && (
              <DocsLink topic="backups.recoveryKey" />
            )}
          </>
        }
        consequence={alsoDeleteFiles ? t("filesDeleted") : undefined}
        extra={
          impact && impact.artifacts > 0 ? (
            <div className="grid gap-3">
              {encrypted && !alsoDeleteFiles && !dest.recoveryKeySavedAt && (
                <RecoveryKeyNudge
                  destinationId={dest.id}
                  title={t("keyFirstTitle")}
                  description={t("keyFirstDescription", {
                    count: impact.artifacts,
                  })}
                  onSaved={() => router.refresh()}
                />
              )}
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border p-3 text-sm">
                <Checkbox
                  checked={alsoDeleteFiles}
                  onCheckedChange={(v) => setAlsoDeleteFiles(v === true)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">
                    {t("alsoDelete", { count: impact.artifacts })}
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {isServer ? t("alsoDeleteServer") : t("alsoDeleteBucket")}
                  </span>
                </span>
              </label>
            </div>
          ) : undefined
        }
        confirmText={dest.name}
        confirmLabel={t("removeConfirm")}
        successMessage={t("removed")}
        optimistic
        onConfirm={async () => {
          hide();
          const res = await gqlAction(
            `mutation ($id: ID!, $deleteArtifacts: Boolean) {
              deleteDestination(id: $id, deleteArtifacts: $deleteArtifacts)
            }`,
            { id: dest.id, deleteArtifacts: alsoDeleteFiles },
          );
          if (!res.ok) restore();
          router.refresh();
          return res;
        }}
      />
    </>
  );

  return {
    pending,
    test,
    saveRecoveryKey,
    openLog: () => setLogOpen(true),
    menu,
    dialogs,
  };
}

function EditDestinationDialog({
  dest,
  open,
  onOpenChange,
}: {
  dest: DestinationCardView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("backups");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [name, setName] = React.useState(dest.name);
  const [accessKey, setAccessKey] = React.useState("");
  const [secretKey, setSecretKey] = React.useState("");

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    onOpenChange(false);
    startTransition(async () => {
      const res = await gqlAction<{
        updateDestination: Pick<
          DestinationCardView,
          "status" | "lastTestError"
        >;
      }>(
        `mutation ($id: ID!, $input: UpdateDestinationInput!) {
          updateDestination(id: $id, input: $input) { status lastTestError }
        }`,
        {
          id: dest.id,
          input: {
            name,
            accessKey: accessKey || null,
            secretKey: secretKey || null,
          },
        },
      );
      router.refresh();
      const saved = res.ok ? res.data?.updateDestination : undefined;
      if (!res.ok) toast.error(res.error);
      else if (accessKey && saved?.status === "error")
        toast.error(t("destination.updatedUnreachable"), {
          description: firstLine(saved.lastTestError ?? ""),
        });
      else {
        toast.success(t("destination.updated"));
        return;
      }
      onOpenChange(true);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("destination.editTitle")}</DialogTitle>
          <DialogDescription>
            {t("destination.editDescription")}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-destination-name">{t("fields.name")}</Label>
              <Input
                id="edit-destination-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {dest.kind === "s3" && (
              <S3KeyFields
                accessKey={accessKey}
                secretKey={secretKey}
                onAccessKey={(e) => setAccessKey(e.target.value)}
                onSecretKey={(e) => setSecretKey(e.target.value)}
                placeholder={t("destination.keepKey")}
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                pending ||
                !name.trim() ||
                Boolean(accessKey) !== Boolean(secretKey)
              }
            >
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
