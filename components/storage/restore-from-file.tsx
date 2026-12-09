"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";

import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { FieldLabel } from "@/components/ui/info-tip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  ARTIFACT_MAGIC_BYTES,
  looksEncrypted,
} from "@/lib/backups/artifact-format";
import { uploadRestore } from "@/lib/backups/restore-upload-client";
import type { ActionResult } from "@/lib/result";
import { useFormats } from "@/lib/i18n/format";

export function RestoreFromFile({
  target,
  open,
  onOpenChange,
}: {
  target: { kind: "app" | "database"; id: string; name: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("backups");
  const f = useFormats();
  const router = useRouter();
  const fileId = React.useId();
  const keyId = React.useId();
  const [file, setFile] = React.useState<File | null>(null);
  const [encrypted, setEncrypted] = React.useState(false);
  const [recoveryKey, setRecoveryKey] = React.useState("");
  const [percent, setPercent] = React.useState<number | null>(null);
  const [lines, setLines] = React.useState<string[]>([]);

  async function pick(picked: File | null) {
    setFile(picked);
    setLines([]);
    setPercent(null);
    if (!picked) {
      setEncrypted(false);
      return;
    }
    const head = new Uint8Array(
      await picked.slice(0, ARTIFACT_MAGIC_BYTES).arrayBuffer(),
    );
    setEncrypted(looksEncrypted(head));
  }

  function reset() {
    setFile(null);
    setEncrypted(false);
    setRecoveryKey("");
    setPercent(null);
    setLines([]);
  }

  async function run(): Promise<ActionResult> {
    if (!file) return { ok: false, error: t("restore.pickFile") };
    setLines([]);
    setPercent(0);
    try {
      await uploadRestore(
        { kind: target.kind, id: target.id },
        file,
        encrypted ? recoveryKey : "",
        (event) => {
          if (event.percent !== undefined) setPercent(event.percent);
          if (event.line)
            setLines((current) => [...current, event.line!].slice(-8));
        },
      );
      router.refresh();
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : t("restore.failed"),
      };
    } finally {
      setPercent(null);
    }
  }

  return (
    <ConfirmAction
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      title={t("restore.fileTitle")}
      confirmLabel={t("actions.restore")}
      successMessage={t("restore.finished")}
      confirmText={target.name}
      confirmDisabled={!file || (encrypted && !recoveryKey.trim())}
      consequence={t("run.restoreConsequence", { kind: target.kind })}
      description={
        <span className="flex flex-col gap-2">
          <span>
            {t.rich("restore.fileDescription", {
              name: target.name,
              strong: (c) => <strong>{c}</strong>,
            })}
          </span>
          {target.kind === "app" && (
            <span>{t("restore.appKeepsSettings")}</span>
          )}
        </span>
      }
      extra={
        <div className="grid gap-4">
          <div className="space-y-2">
            <FieldLabel
              htmlFor={fileId}
              info={t("restore.backupFileInfo")}
              docs="backups.restore"
            >
              {t("restore.backupFile")}
            </FieldLabel>
            <Input
              id={fileId}
              type="file"
              accept=".gz,.tgz,.age"
              onChange={(e) => void pick(e.target.files?.[0] ?? null)}
            />
            {file && (
              <p className="text-xs text-muted-foreground">
                {file.name} · {f.bytes(file.size)}
                {encrypted ? ` · ${t("restore.encrypted")}` : ""}
              </p>
            )}
          </div>

          {encrypted && (
            <div className="space-y-2">
              <FieldLabel
                htmlFor={keyId}
                info={t("restore.recoveryKeyInfo")}
                docs="backups.recoveryKey"
              >
                {t("restore.recoveryKey")}
              </FieldLabel>
              <Input
                id={keyId}
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                placeholder="AGE-SECRET-KEY-1"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          )}

          {percent !== null && (
            <div className="space-y-2">
              <Progress value={percent} />
              <p className="text-xs text-muted-foreground">
                {percent < 100
                  ? t("restore.uploading", { percent })
                  : t("restore.restoring", { kind: target.kind })}
              </p>
              {lines.length > 0 && (
                <pre className="max-h-32 overflow-auto rounded-xl border border-border bg-surface p-2 text-[11px] leading-relaxed text-muted-foreground">
                  {lines.join("\n")}
                </pre>
              )}
            </div>
          )}
        </div>
      }
      onConfirm={run}
    />
  );
}
