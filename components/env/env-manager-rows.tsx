"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  FileCode2,
  MessageSquareText,
  Pencil,
  Settings,
  Share2,
  Trash2,
  Unlink,
} from "lucide-react";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { InfoTip } from "@/components/ui/info-tip";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { RowActions } from "@/components/shared/row-actions";
import { TimeAgo } from "@/components/shared/time-ago";
import { EnvSelectBox } from "@/components/env/env-bulk-selection";
import {
  EnvValueCell,
  EnvValueUnderKey,
} from "@/components/env/env-value-cell";
import { EnvAuthorCell } from "@/components/env/env-author-cell";
import { EnvEditButton } from "@/components/env/env-edit-button";
import { EnvListRow, EnvNotePanel } from "@/components/env/env-list";
import { DatabaseLogo } from "@/components/storage/database-logo";
import {
  useSavedToast,
  type AutoLinked,
} from "@/components/env/env-var-edit-form";
import { gqlAction } from "@/lib/graphql-client";
import { envNameLooksSensitive } from "@/lib/env/env-secret-name";
import type { EnvVarDTO } from "@/lib/types/env";
import type { AppSharedVarDTO } from "@/lib/data/shared-vars/app-view";
import type { EnvExampleKeyDTO } from "@/lib/data/env/example";

export type EnvRow =
  ({ kind: "standalone" } & EnvVarDTO) | ({ kind: "shared" } & AppSharedVarDTO);

export const rowKey = (row: EnvRow) => `${row.kind}:${row.id}`;

type EnvWords = ReturnType<typeof useTranslations<"env">>;

function NoteMark({ note, open }: { note?: string | null; open: boolean }) {
  const t = useTranslations("env.rows");
  if (!note || open) return null;
  return (
    <MessageSquareText
      aria-label={t("hasNote")}
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
}

export function StandaloneRow({
  row,
  open,
  onToggle,
  onEdit,
  onDelete,
}: {
  row: { kind: "standalone" } & EnvVarDTO;
  open: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("env");
  const router = useRouter();
  const editLabel = row.connected
    ? t("fields.rename")
    : row.type === "secret"
      ? t("fields.editNote")
      : t("fields.edit");
  return (
    <EnvListRow
      select={<EnvSelectBox id={rowKey(row)} />}
      open={open}
      onToggle={onToggle}
      keyCell={
        <>
          <div className="flex items-center gap-2">
            <VariableKey row={row} />
            <NoteMark note={row.note} open={open} />
            {row.type === "plain" &&
              !row.detectedDatabase &&
              envNameLooksSensitive(row.key) && <LooksLikeSecretBadge />}
            {row.database && !row.database.reachable && (
              <SimpleTooltip content={row.database.hint}>
                <Badge
                  variant="outline"
                  className="text-[10px] font-normal whitespace-nowrap text-destructive"
                >
                  {t("rows.unreachable")}
                </Badge>
              </SimpleTooltip>
            )}
          </div>
          <EnvValueUnderKey value={row.value} masked={row.masked} />
        </>
      }
      value={<EnvValueCell value={row.value} masked={row.masked} />}
      modified={<TimeAgo at={row.updatedAt} />}
      author={<EnvAuthorCell author={row.updatedBy ?? row.createdBy ?? null} />}
      actions={
        <RowActions
          title={row.key}
          actions={[
            row.connected && {
              label: t("fields.unlink"),
              icon: Unlink,
              onSelect: () =>
                void unlinkVariable(
                  row.id,
                  row.key,
                  row.database?.name,
                  t,
                ).then((ok) => ok && router.refresh()),
            },
            { label: editLabel, icon: Pencil, onSelect: onEdit },
            {
              label: t("fields.delete"),
              icon: Trash2,
              destructive: true,
              onSelect: onDelete,
            },
          ]}
        >
          <div className="flex justify-end gap-1">
            {row.connected && (
              <UnlinkButton
                id={row.id}
                envKey={row.key}
                database={row.database?.name}
              />
            )}
            <EnvEditButton
              secret={row.type === "secret" && !row.connected}
              label={row.connected ? t("fields.rename") : t("fields.edit")}
              onClick={onEdit}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-destructive"
              onClick={onDelete}
              aria-label={t("fields.delete")}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        </RowActions>
      }
      panel={
        <EnvNotePanel
          note={row.note}
          action={
            !row.connected && (
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 text-muted-foreground hover:text-foreground"
                onClick={onEdit}
              >
                <Pencil className="size-3.5" />
                {row.note ? t("fields.editNote") : t("fields.addNote")}
              </Button>
            )
          }
        />
      }
    />
  );
}

// A name the app's .env.example asks for: its note guides, its example waits in the field.
export function PendingRow({
  item,
  appId,
  open,
  onToggle,
  onDismiss,
}: {
  item: EnvExampleKeyDTO;
  appId: string;
  open: boolean;
  onToggle: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslations("env");
  const tc = useTranslations("common");
  const savedToast = useSavedToast();
  const selectId = `pending:${item.id}`;
  const router = useRouter();
  const [value, setValue] = React.useState(item.example ?? "");
  const [secret, setSecret] = React.useState(false);
  const [saving, startSaving] = React.useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    startSaving(async () => {
      type AddResult = { added: number; autoLinked: AutoLinked[] };
      const res = await gqlAction<{ addEnv: AddResult }, AddResult>(
        `mutation($appId: ID!, $entries: [EnvEntryInput!]!) {
          addEnv(id: $appId, entries: $entries) {
            added autoLinked { key database }
          }
        }`,
        {
          appId,
          entries: [
            {
              key: item.key,
              value,
              note: item.note ?? undefined,
              secret: secret || undefined,
            },
          ],
        },
        (d) => d.addEnv,
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      savedToast(t("fields.variableAdded"), res.data?.autoLinked ?? []);
      router.refresh();
    });
  }

  return (
    <EnvListRow
      tone="pending"
      select={<EnvSelectBox id={selectId} />}
      open={open}
      onToggle={onToggle}
      keyCell={
        <div className="flex items-center gap-2">
          {item.key}
          <NoteMark note={item.note} open={open} />
          <InfoTip
            tone="warning"
            label={t("rows.needsValue")}
            className="size-4"
            content={t("rows.needsValueInfo")}
            docs="env.example"
          />
        </div>
      }
      value={<span className="text-xs text-muted-foreground">-</span>}
      modified={<TimeAgo at={item.seenAt} />}
      author={
        <span className="flex w-fit items-center gap-2 text-xs text-muted-foreground">
          <FileCode2 className="size-4 shrink-0" />
          .env.example
        </span>
      }
      actions={
        <SimpleTooltip content={t("rows.dismissTip")}>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onDismiss}
            aria-label={tc("remove")}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="size-4" />
          </Button>
        </SimpleTooltip>
      }
      panel={
        <div className="grid gap-6 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <EnvNotePanel note={item.note} />
          <form onSubmit={save} className="space-y-2">
            <p className="text-xs font-medium">{t("fields.value")}</p>
            <Input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={
                secret ? t("rows.pasteSecret") : t("rows.pasteValue")
              }
              aria-label={t("rows.valueFor", { key: item.key })}
              autoFocus
              className="h-8 font-mono text-xs"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <Switch checked={secret} onCheckedChange={setSecret} />
                {t("fields.secret")}
              </label>
              <Button type="submit" size="sm" disabled={saving}>
                {tc("save")}
              </Button>
            </div>
          </form>
        </div>
      }
    />
  );
}

export function SharedRow({
  row,
  open,
  onToggle,
  appId,
  manageable,
  composeSetsIt,
  storeManaged,
  onRemoved,
  onRestored,
}: {
  row: { kind: "shared" } & AppSharedVarDTO;
  open: boolean;
  onToggle: () => void;
  appId: string;
  manageable: boolean;
  composeSetsIt: boolean;
  storeManaged: boolean;
  onRemoved: () => void;
  onRestored: () => void;
}) {
  const t = useTranslations("env");
  return (
    <EnvListRow
      select={<EnvSelectBox id={rowKey(row)} />}
      open={open}
      onToggle={onToggle}
      keyCell={
        <>
          <div className="flex items-center gap-2">
            {row.key}
            <NoteMark note={row.note} open={open} />
            <Badge
              variant="muted"
              className="gap-1 text-[10px] font-normal whitespace-nowrap"
            >
              <Share2 className="size-3" />
              {t("fields.shared")}
            </Badge>
            {composeSetsIt && (
              <SimpleTooltip
                content={t(storeManaged ? "rows.appTip" : "rows.composeTip")}
              >
                <Badge
                  variant="outline"
                  className="text-[10px] font-normal whitespace-nowrap"
                >
                  {t(storeManaged ? "rows.inApp" : "rows.inCompose")}
                </Badge>
              </SimpleTooltip>
            )}
            {row.type === "plain" &&
              row.linked &&
              envNameLooksSensitive(row.key) && <LooksLikeSecretBadge />}
          </div>
          <EnvValueUnderKey value={row.value} masked={row.masked} />
        </>
      }
      value={<EnvValueCell value={row.value} masked={row.masked} />}
      modified={<TimeAgo at={row.updatedAt} />}
      author={<EnvAuthorCell author={row.updatedBy ?? null} />}
      actions={
        <SharedRowActions
          row={row}
          appId={appId}
          manageable={manageable}
          onRemoved={onRemoved}
          onRestored={onRestored}
        />
      }
      panel={<EnvNotePanel note={row.note} />}
    />
  );
}

function SharedRowActions({
  row,
  appId,
  manageable,
  onRemoved,
  onRestored,
}: {
  row: AppSharedVarDTO;
  appId: string;
  manageable: boolean;
  onRemoved: () => void;
  onRestored: () => void;
}) {
  const t = useTranslations("env");
  const router = useRouter();

  function removeFromApp() {
    onRemoved();
    void (async () => {
      const res = await gqlAction(
        `mutation($varId: ID!, $appId: ID!, $linked: Boolean!) {
           setSharedVarAppLink(varId: $varId, appId: $appId, linked: $linked)
         }`,
        { varId: row.id, appId, linked: false },
      );
      if (res.ok) {
        toast.success(t("rows.removedFromApp", { key: row.key }));
        router.refresh();
      } else {
        onRestored();
        toast.error(res.error);
      }
    })();
  }

  return (
    <RowActions
      title={row.key}
      actions={[
        manageable && {
          label: t("rows.manage"),
          icon: Settings,
          href: `/variables?tab=shared&edit=${row.id}`,
        },
        {
          label: t("fields.removeFromApp"),
          icon: Unlink,
          destructive: true,
          onSelect: removeFromApp,
        },
      ]}
    >
      <div className="flex justify-end gap-1">
        {manageable && (
          <SimpleTooltip content={t("rows.manageTip")}>
            <Button
              variant="ghost"
              size="icon-sm"
              asChild
              aria-label={t("rows.manage")}
            >
              <Link href={`/variables?tab=shared&edit=${row.id}`}>
                <Settings className="size-4" />
              </Link>
            </Button>
          </SimpleTooltip>
        )}
        <SimpleTooltip content={t("rows.removeFromAppTip")}>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={removeFromApp}
            aria-label={t("fields.removeFromApp")}
            className="text-muted-foreground hover:text-destructive"
          >
            <Unlink className="size-4" />
          </Button>
        </SimpleTooltip>
      </div>
    </RowActions>
  );
}

// The logo and the name both open the database a value comes from.
function VariableKey({ row }: { row: EnvVarDTO }) {
  const t = useTranslations("env.rows");
  const db = row.database ?? row.detectedDatabase;
  if (!db) return <>{row.key}</>;
  return (
    <SimpleTooltip
      content={
        row.database
          ? t("comesFrom", { name: db.name })
          : t("pointsAt", { name: db.name })
      }
    >
      <Link
        href={`/storage/databases/${db.id}`}
        className="flex min-w-0 items-center gap-2 hover:underline"
      >
        <DatabaseLogo type={db.type} logo={db.logo} size={18} />
        {row.key}
      </Link>
    </SimpleTooltip>
  );
}

// Unlink keeps today's value and stops following; Delete stays its own action.
async function unlinkVariable(
  id: string,
  envKey: string,
  database: string | undefined,
  t: EnvWords,
): Promise<boolean> {
  const res = await gqlAction(
    /* GraphQL */ `
      mutation ($id: ID!) {
        unlinkEnv(id: $id) {
          id
        }
      }
    `,
    { id },
  );
  if (!res.ok) {
    toast.error(res.error);
    return false;
  }
  toast.success(
    database
      ? t("rows.unlinked", { key: envKey, database })
      : t("rows.unlinkedOwn", { key: envKey }),
    { description: t("rows.unlinkedDescription") },
  );
  return true;
}

function UnlinkButton({
  id,
  envKey,
  database,
}: {
  id: string;
  envKey: string;
  database?: string;
}) {
  const t = useTranslations("env");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  return (
    <SimpleTooltip content={t("fields.unlink")}>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={pending}
        aria-label={t("fields.unlink")}
        onClick={() =>
          startTransition(async () => {
            if (await unlinkVariable(id, envKey, database, t)) router.refresh();
          })
        }
      >
        <Unlink className="size-4" />
      </Button>
    </SimpleTooltip>
  );
}

function LooksLikeSecretBadge() {
  const t = useTranslations("env.rows");
  return (
    <InfoTip
      tone="warning"
      label={t("credential")}
      className="size-4"
      content={t("credentialTip")}
    />
  );
}

export const PLACEHOLDER_KEYS = ["DATABASE_URL", "API_KEY", "NODE_ENV"];

const PLACEHOLDER_AUTHOR = {
  id: "loading",
  name: "Someone",
  username: "someone",
  avatarColor: "",
  avatarUrl: null,
};

// What a typical App's variables offer the filters: both types, one editor.
export const PLACEHOLDER_FACET_ROWS = (["plain", "secret"] as const).map(
  (type) =>
    ({
      type,
      kind: "standalone",
      updatedBy: PLACEHOLDER_AUTHOR,
    }) as unknown as EnvRow,
);

// A variable's row while the tab loads: its real cells, the values boned.
export function EnvRowSkeleton({ envKey }: { envKey: string }) {
  const t = useTranslations("env");
  const placeholderActions = [
    { label: t("fields.edit"), icon: Pencil, disabled: true },
    {
      label: t("fields.delete"),
      icon: Trash2,
      destructive: true,
      disabled: true,
    },
  ];
  return (
    <EnvListRow
      select={<EnvSelectBox id={envKey} />}
      open={false}
      onToggle={() => {}}
      keyCell={
        <>
          <Bone>{envKey}</Bone>
          <Bone box className="w-full md:hidden">
            <EnvValueUnderKey value="" masked />
          </Bone>
        </>
      }
      value={
        <Bone box className="w-full">
          <EnvValueCell value="" masked />
        </Bone>
      }
      modified={<Bone>{t("rows.skeletonAge")}</Bone>}
      author={
        <Bone box>
          <EnvAuthorCell author={PLACEHOLDER_AUTHOR} />
        </Bone>
      }
      actions={
        <RowActions title={envKey} actions={placeholderActions}>
          <div className="flex justify-end gap-1">
            {[Pencil, Trash2].map((Icon, i) => (
              <Bone box key={i}>
                <Button variant="ghost" size="icon-sm" disabled>
                  <Icon className="size-4" />
                </Button>
              </Bone>
            ))}
          </div>
        </RowActions>
      }
      panel={null}
    />
  );
}
