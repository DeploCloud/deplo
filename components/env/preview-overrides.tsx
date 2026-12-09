"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  ChevronDown,
  GitPullRequest,
  Info,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  EnvBulkSelection,
  EnvSelectionCell,
  EnvSelectionHead,
} from "@/components/env/env-bulk-selection";
import {
  EnvValueCell,
  EnvValueUnderKey,
} from "@/components/env/env-value-cell";
import {
  EnvRowsEditor,
  filledRows,
  invalidRows,
  type EnvRow,
} from "@/components/env/env-rows-editor";
import { SecretRow } from "@/components/env/secret-row";
import { clashingKeys } from "@/components/env/env-parse";
import { ReplaceExistingConfirm } from "@/components/env/replace-existing-confirm";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { TimeAgo } from "@/components/shared/time-ago";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";

export interface PreviewOverride {
  key: string;
  type: string;
  updatedAt: string;
}

const OVERRIDE_SORT = {
  key: (o: PreviewOverride) => o.key,
  modified: (o: PreviewOverride) => Date.parse(o.updatedAt),
};

export function PreviewOverrides({
  appId,
  overrides,
}: {
  appId: string;
  overrides: PreviewOverride[];
}) {
  const t = useTranslations("env");
  const tc = useTranslations("common");
  const router = useRouter();
  const [open, setOpen] = React.useState(overrides.length > 0);
  const {
    visible: visibleOverrides,
    remove: hideOverride,
    restore: restoreOverride,
  } = useOptimisticRemove(overrides, (o) => o.key);
  const sorted = useTableSort(visibleOverrides, OVERRIDE_SORT);
  const [pending, startTransition] = React.useTransition();
  const [addOpen, setAddOpen] = React.useState(false);
  const [rows, setRows] = React.useState<EnvRow[]>([{ key: "", value: "" }]);
  const [secret, setSecret] = React.useState(false);
  const [clashes, setClashes] = React.useState<string[]>([]);

  const filled = filledRows(rows);
  const invalid = invalidRows(rows);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const found = clashingKeys(
      filled.map((r) => r.key),
      overrides.filter((o) => o.type !== "secret").map((o) => o.key),
    );
    if (found.length > 0) setClashes(found);
    else save();
  }

  function save() {
    const typed = { rows, secret };
    setAddOpen(false);
    setRows([{ key: "", value: "" }]);
    setSecret(false);
    startTransition(async () => {
      const results = await Promise.all(
        filled.map((r) =>
          gqlAction(
            `mutation ($appId: ID!, $key: String!, $value: String!, $secret: Boolean) {
              setPreviewEnvVar(appId: $appId, key: $key, value: $value, secret: $secret)
            }`,
            {
              appId,
              key: r.key.trim(),
              value: r.value,
              secret: filled.length === 1 ? secret : false,
            },
          ),
        ),
      );
      const failed = results.filter((r) => !r.ok);
      const saved = results.length - failed.length;
      if (saved > 0) {
        toast.success(t("preview.saved", { count: saved }));
        router.refresh();
      }
      if (failed.length > 0) {
        setRows(typed.rows);
        setSecret(typed.secret);
        setAddOpen(true);
        toast.error(failed[0].ok ? t("preview.saveFailed") : failed[0].error);
      }
    });
  }

  function remove(k: string) {
    hideOverride(k);
    startTransition(async () => {
      const res = await gqlAction(
        `mutation ($appId: ID!, $key: String!) {
          deletePreviewEnvVar(appId: $appId, key: $key)
        }`,
        { appId, key: k },
      );
      if (res.ok) toast.success(t("preview.removed"));
      else {
        restoreOverride(k);
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  const addButton = (
    <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
      <Plus className="size-4" />
      {t("preview.add")}
    </Button>
  );

  return (
    <section className="space-y-4">
      <div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="group flex items-center gap-2 text-left"
          >
            <ChevronDown
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-180",
              )}
            />
            <h3 className="flex items-center gap-2 text-sm font-medium">
              {t("preview.title")}
              {visibleOverrides.length > 0 && (
                <Badge variant="muted" className="text-[10px] font-normal">
                  {visibleOverrides.length}
                </Badge>
              )}
            </h3>
          </button>
          <InfoTip content={t("preview.info")} docs="env.previewOverrides" />
        </div>
        <p className="mt-1 pl-6 text-sm text-muted-foreground">
          {t("preview.description")}
        </p>
      </div>

      {open &&
        (visibleOverrides.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border px-4 py-3">
            <p className="text-sm text-muted-foreground">
              {t("preview.empty")}
            </p>
            {addButton}
          </div>
        ) : (
          <div className="space-y-3">
            <EnvBulkSelection
              items={visibleOverrides.map((row) => ({
                ...row,
                id: row.key,
                remove: () =>
                  gqlAction(
                    `mutation($appId: ID!, $key: String!) {
                    deletePreviewEnvVar(appId: $appId, key: $key)
                  }`,
                    { appId, key: row.key },
                  ),
              }))}
              onRemoved={(ids) => ids.forEach(hideOverride)}
              removeConsequence={t("preview.removeConsequence")}
            >
              <div className="rounded-xl border border-border">
                <Table className="max-md:[&_td]:px-2 max-md:[&_td>div]:flex-wrap max-md:[&_th]:px-2">
                  <TableHeader>
                    <TableRow>
                      <EnvSelectionHead />
                      <SortableHead
                        column="key"
                        sort={sorted.sort}
                        onSort={sorted.toggle}
                        className="whitespace-nowrap max-md:w-full"
                      >
                        {t("fields.key")}
                      </SortableHead>
                      <TableHead className="w-full max-md:hidden">
                        {t("fields.value")}
                      </TableHead>
                      <SortableHead
                        column="modified"
                        sort={sorted.sort}
                        onSort={sorted.toggle}
                        className="whitespace-nowrap max-md:hidden"
                      >
                        {t("fields.lastModified")}
                      </SortableHead>
                      <TableHead className="text-right whitespace-nowrap">
                        {t("fields.actions")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sorted.rows.map((o) => (
                      <TableRow key={o.key}>
                        <EnvSelectionCell id={o.key} />
                        <TableCell className="font-mono text-xs font-medium max-md:break-all max-md:whitespace-normal">
                          <div className="flex items-center gap-2">
                            {o.key}
                            <Badge
                              variant="muted"
                              className="gap-1 text-[10px] font-normal whitespace-nowrap"
                            >
                              <GitPullRequest className="size-3" />
                              {t("preview.badge")}
                            </Badge>
                          </div>
                          <EnvValueUnderKey value="" masked />
                        </TableCell>
                        <TableCell className="max-md:hidden">
                          <EnvValueCell value="" masked />
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap text-muted-foreground max-md:hidden">
                          <TimeAgo at={o.updatedAt} />
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="text-muted-foreground hover:text-destructive"
                              disabled={pending}
                              onClick={() => remove(o.key)}
                              aria-label={t("preview.delete", { key: o.key })}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </EnvBulkSelection>
            <div className="flex justify-end">{addButton}</div>
          </div>
        ))}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("preview.dialogTitle")}</DialogTitle>
            <DialogDescription>
              {t("preview.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={submit}>
            <div className="space-y-4">
              <EnvRowsEditor rows={rows} onChange={setRows} />

              {filled.length > 1 ? (
                <p className="flex items-start gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-xs text-muted-foreground">
                  <Info className="mt-px size-3.5 shrink-0" />
                  <span>{t("preview.pastedPlain")}</span>
                </p>
              ) : (
                <SecretRow secret={secret} onChange={setSecret} />
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
                disabled={pending}
              >
                {tc("cancel")}
              </Button>
              <Button
                type="submit"
                disabled={pending || filled.length === 0 || invalid.length > 0}
              >
                {pending && <Loader2 className="size-4 animate-spin" />}
                {t("preview.saveCount", { count: filled.length })}
              </Button>
            </DialogFooter>
          </form>
          <ReplaceExistingConfirm
            keys={clashes}
            noun="override"
            onClose={() => setClashes([])}
            onConfirm={save}
          />
        </DialogContent>
      </Dialog>
    </section>
  );
}
