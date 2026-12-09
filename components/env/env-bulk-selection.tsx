"use client";

import * as React from "react";
import { Copy, LockKeyhole, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TableCell, TableHead } from "@/components/ui/table";
import { SelectionBar } from "@/components/shared/card-selection";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  claimEnvSelection,
  registerEnvSelection,
  copyEnvItems,
  readableEnvItems,
  retainEnvSelection,
  runEnvBulk,
  type BulkEnvItem,
} from "@/lib/env-bulk";

const SelectionContext = React.createContext<{
  items: BulkEnvItem[];
  selected: ReadonlySet<string>;
  pending: boolean;
  toggle: (ids: string[], checked: boolean) => void;
} | null>(null);

function selectable(item: BulkEnvItem) {
  return Boolean(
    item.remove || item.makeSecret || readableEnvItems([item]).length,
  );
}

export function EnvBulkSelection({
  items,
  onRemoved,
  removeConsequence,
  children,
}: {
  items: BulkEnvItem[];
  onRemoved: (ids: string[]) => void;
  removeConsequence: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("env.bulk");
  const tc = useTranslations("common");
  const router = useRouter();
  const selectionId = React.useId();
  const available = items.filter(selectable);
  const scope = JSON.stringify(available.map((item) => item.id));
  const [selection, setSelection] = React.useState({
    scope,
    ids: new Set<string>(),
  });
  if (selection.scope !== scope) {
    setSelection({
      scope,
      ids: retainEnvSelection(
        selection.ids,
        available.map((item) => item.id),
      ),
    });
  }
  const selected = retainEnvSelection(
    selection.ids,
    available.map((item) => item.id),
  );
  const [pending, setPending] = React.useState(false);
  const busy = React.useRef(false);
  const [confirmation, setConfirmation] = React.useState<{
    action: "remove" | "makeSecret";
    items: BulkEnvItem[];
  } | null>(null);
  const [converted, setConverted] = React.useState<ReadonlySet<string>>(
    new Set(),
  );
  React.useEffect(
    () =>
      registerEnvSelection(selectionId, () => {
        if (busy.current) return;
        setSelection((previous) => ({ ...previous, ids: new Set() }));
        setConfirmation(null);
      }),
    [selectionId],
  );
  const picked = available.filter((item) => selected.has(item.id));
  const removable = picked.filter((item) => item.remove);
  const convertible = picked.filter(
    (item) => item.makeSecret && !converted.has(item.id),
  );
  const readable = readableEnvItems(
    picked.filter((item) => !converted.has(item.id)),
  );

  function toggle(ids: string[], checked: boolean) {
    if (busy.current) return;
    if (checked) claimEnvSelection(selectionId);
    setSelection((previous) => {
      const next = retainEnvSelection(
        previous.ids,
        available.map((item) => item.id),
      );
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return { scope, ids: next };
    });
  }

  async function execute() {
    if (!confirmation || busy.current) return { ok: true as const };
    busy.current = true;
    setPending(true);
    try {
      const result = await runEnvBulk(confirmation.items, confirmation.action);
      setConfirmation(null);
      setSelection({ scope, ids: new Set(result.failed) });
      if (confirmation.action === "remove") onRemoved(result.succeeded);
      else {
        const secretIds = new Set(
          confirmation.items
            .filter((item) => result.succeeded.includes(item.id))
            .map((item) => item.secretId ?? item.id),
        );
        setConverted(
          (previous) =>
            new Set([
              ...previous,
              ...items
                .filter((item) => secretIds.has(item.secretId ?? item.id))
                .map((item) => item.id),
            ]),
        );
      }
      if (result.succeeded.length) {
        toast.success(
          confirmation.action === "remove"
            ? t("removed", { count: result.succeeded.length })
            : t("madeSecret", { count: result.succeeded.length }),
        );
        router.refresh();
      }
      if (result.errors.length) {
        toast.error(
          t("failed", {
            count: result.failed.length,
            error: result.errors[0],
          }),
        );
      }
      return { ok: true as const };
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(copyEnvItems(readable));
      toast.success(t("copied", { count: readable.length }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("copyFailed"));
    }
  }

  return (
    <SelectionContext.Provider
      value={{ items: available, selected, pending, toggle }}
    >
      <SelectionBar
        count={selected.size}
        disabled={pending}
        onSelectAll={() =>
          toggle(
            available.map((item) => item.id),
            true,
          )
        }
        onClear={() => toggle([...selected], false)}
      >
        {readable.length > 0 && (
          <Button size="sm" variant="ghost" disabled={pending} onClick={copy}>
            <Copy className="size-4" />
            {t("copyPlain", { count: readable.length })}
          </Button>
        )}
        {convertible.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() =>
              setConfirmation({ action: "makeSecret", items: convertible })
            }
          >
            <LockKeyhole className="size-4" />
            {t("makeSecret", { count: convertible.length })}
          </Button>
        )}
        {removable.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={pending}
            onClick={() =>
              setConfirmation({ action: "remove", items: removable })
            }
          >
            <Trash2 className="size-4" />
            {t("remove", { count: removable.length })}
          </Button>
        )}
      </SelectionBar>
      {children}
      <ConfirmAction
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open && !busy.current) setConfirmation(null);
        }}
        title={
          confirmation?.action === "remove"
            ? t("removeTitle", { count: confirmation.items.length })
            : t("makeSecretTitle", { count: confirmation?.items.length ?? 0 })
        }
        description={
          confirmation?.action === "remove"
            ? t("removeDescription")
            : t("makeSecretDescription")
        }
        consequence={
          confirmation?.action === "remove"
            ? removeConsequence
            : t("makeSecretConsequence")
        }
        confirmLabel={
          confirmation?.action === "remove"
            ? tc("remove")
            : t("makeSecretConfirm")
        }
        variant={confirmation?.action === "remove" ? "destructive" : "default"}
        confirmDisabled={pending}
        onConfirm={execute}
      />
    </SelectionContext.Provider>
  );
}

function useSelection() {
  const context = React.useContext(SelectionContext);
  if (!context) throw new Error("ENV selection requires EnvBulkSelection");
  return context;
}

export function EnvSelectAll({ ids }: { ids?: string[] }) {
  const { items, selected, pending, toggle } = useSelection();
  const visible = items.filter((item) => !ids || ids.includes(item.id));
  const count = visible.filter((item) => selected.has(item.id)).length;
  const t = useTranslations("env.bulk");
  return (
    <Checkbox
      aria-label={t("selectAll")}
      disabled={pending || visible.length === 0}
      checked={
        count === 0 ? false : count === visible.length ? true : "indeterminate"
      }
      onCheckedChange={(checked) =>
        toggle(
          visible.map((item) => item.id),
          checked === true,
        )
      }
    />
  );
}

export function EnvSelectBox({ id }: { id: string }) {
  const { items, selected, pending, toggle } = useSelection();
  const item = items.find((row) => row.id === id);
  const t = useTranslations("env.bulk");
  return (
    <Checkbox
      aria-label={item ? t("select", { key: item.key }) : t("selectVariable")}
      checked={selected.has(id)}
      disabled={pending || !item}
      onCheckedChange={(checked) => toggle([id], checked === true)}
    />
  );
}

export function EnvSelectionHead({ ids }: { ids?: string[] }) {
  return (
    <TableHead className="w-10 max-md:hidden">
      <EnvSelectAll ids={ids} />
    </TableHead>
  );
}

export function EnvSelectionCell({ id }: { id: string }) {
  return (
    <TableCell className="w-10 max-md:hidden">
      <EnvSelectBox id={id} />
    </TableCell>
  );
}
