"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Info } from "lucide-react";
import { DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { envNameLooksSensitive } from "@/lib/env/env-secret-name";
import { clashingKeys } from "@/components/env/env-parse";
import { ReplaceExistingConfirm } from "@/components/env/replace-existing-confirm";
import {
  EnvRowsEditor,
  filledRows,
  invalidRows,
  type EnvRow,
} from "@/components/env/env-rows-editor";
import { SecretRow } from "@/components/env/secret-row";
import {
  linkedOf,
  useSavedToast,
  type AutoLinked,
  type SavedVar,
} from "@/components/env/env-var-edit-form";
import { PANEL_BODY_MAX } from "@/components/shared/sliding-panels";

export function StandaloneTab({
  appId,
  existingKeys,
  onDone,
}: {
  appId: string;
  existingKeys: string[];
  onDone: () => void;
}) {
  const t = useTranslations("env");
  const tc = useTranslations("common");
  const savedToast = useSavedToast();
  const [rows, setRows] = React.useState<EnvRow[]>([{ key: "", value: "" }]);
  const [clashes, setClashes] = React.useState<string[]>([]);
  const [secret, setSecret] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const router = useRouter();

  const filled = filledRows(rows);
  const invalid = invalidRows(rows);
  const looksSecret =
    !secret &&
    filled.length === 1 &&
    envNameLooksSensitive(filled[0].key.trim());

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    const found = clashingKeys(
      filled.map((r) => r.key),
      existingKeys,
    );
    if (found.length > 0) setClashes(found);
    else save();
  }

  function save() {
    startTransition(async () => {
      if (filled.length === 1) {
        const res = await gqlAction<{ upsertEnv: SavedVar }>(
          `mutation($input: UpsertEnvInput!) {
            upsertEnv(input: $input) { key connected database { name } }
          }`,
          {
            input: {
              appId,
              key: filled[0].key.trim(),
              value: filled[0].value,
              type: secret ? "secret" : "plain",
              note: filled[0].note?.trim() || undefined,
            },
          },
        );
        if (res.ok) {
          onDone();
          savedToast(t("fields.variableAdded"), linkedOf(res.data?.upsertEnv));
        } else toast.error(res.error);
        router.refresh();
        return;
      }
      type AddResult = {
        added: number;
        skippedSecrets: number;
        autoLinked: AutoLinked[];
      };
      const res = await gqlAction<{ addEnv: AddResult }, AddResult>(
        `mutation($appId: ID!, $entries: [EnvEntryInput!]!) {
          addEnv(id: $appId, entries: $entries) {
            added skippedSecrets autoLinked { key database }
          }
        }`,
        {
          appId,
          entries: filled.map((r) => ({
            key: r.key.trim(),
            value: r.value,
            note: r.note?.trim() || undefined,
          })),
        },
        (d) => d.addEnv,
      );
      if (res.ok && res.data != null) {
        onDone();
        const { added, skippedSecrets, autoLinked } = res.data;
        savedToast(
          skippedSecrets > 0
            ? t("manager.addedSkipped", { added, skipped: skippedSecrets })
            : t("dialog.added", { added }),
          autoLinked,
        );
      } else if (!res.ok) {
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  return (
    <>
      <form onSubmit={onSubmit}>
        <div
          className={cn("space-y-4 overflow-y-auto px-6 py-4", PANEL_BODY_MAX)}
        >
          <EnvRowsEditor rows={rows} onChange={setRows} notes />

          {looksSecret && (
            <p className="flex items-start gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-xs text-muted-foreground">
              <Info className="mt-px size-3.5 shrink-0" />
              <span>
                {t("dialog.looksSecret", { key: filled[0].key.trim() })}
              </span>
            </p>
          )}

          {filled.length > 1 ? (
            <p className="flex items-start gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-xs text-muted-foreground">
              <Info className="mt-px size-3.5 shrink-0" />
              <span>{t("dialog.pastedPlain")}</span>
            </p>
          ) : (
            <SecretRow secret={secret} onChange={setSecret} />
          )}
        </div>

        <DialogFooter className="items-center border-t border-border px-6 py-4 sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {t("dialog.pasteHint")}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onDone}>
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending || filled.length === 0 || invalid.length > 0}
            >
              {pending && <Spinner className="size-4" />}
              {t("dialog.addCount", { count: filled.length })}
            </Button>
          </div>
        </DialogFooter>
      </form>
      <ReplaceExistingConfirm
        keys={clashes}
        noun="variable"
        onClose={() => setClashes([])}
        onConfirm={save}
      />
    </>
  );
}
