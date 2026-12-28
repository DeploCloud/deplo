"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import {
  Trash2,
  ShieldAlert,
  FolderTree,
  ServerCog,
  Bot,
  Pencil,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { ALL_CAPABILITIES } from "@/lib/types/identity";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { RowActions } from "@/components/shared/row-actions";
import { ROW_ACTIONS_CELL } from "@/components/shared/row-actions-cell";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import {
  TOKEN_PRESET_ICON,
  CUSTOM_TOKEN_ICON,
} from "@/components/settings/tokens/new-token-menu";
import { gqlAction } from "@/lib/graphql-client";
import { CAPABILITY_META } from "@/lib/capabilities";
import { presetIdFor } from "@/lib/token-presets";
import { scopeLabel } from "@/components/settings/tokens/scope-label";
import { revokeDescription } from "@/components/settings/tokens/revoke-copy";
import { ReaderTime } from "@/components/shared/reader-time";
import type { ApiTokenDTO } from "@/lib/data/tokens/listing";
import { useFormats } from "@/lib/i18n/format";

export function TokensList({
  tokens,
  names,
  activeTeamId,
  loading = false,
}: {
  loading?: boolean;
  tokens: ApiTokenDTO[];
  names: Record<string, string>;
  activeTeamId: string;
}) {
  const tl = useTranslations("tokens.list");
  const ts = useTranslations("tokens.scope");
  const tp = useTranslations("tokens.presets");
  const tr = useTranslations("tokens.revoke");
  const te = useTranslations("tokens.editor");
  const f = useFormats();
  const router = useRouter();
  const [revoke, setRevoke] = React.useState<ApiTokenDTO | null>(null);
  const {
    visible: rows,
    remove,
    restore,
  } = useOptimisticRemove(tokens, (t) => t.id);
  const sorted = useTableSort(rows, {
    name: (t: ApiTokenDTO) => t.name,
    permissions: (t: ApiTokenDTO) => {
      const id = presetIdFor(t.capabilities);
      return id ? tp(`${id}.name`) : te("custom");
    },
    access: (t: ApiTokenDTO) => scopeLabel(ts, t, names).text,
    lastUsed: (t: ApiTokenDTO) =>
      t.lastUsedAt ? Date.parse(t.lastUsedAt) : null,
  });
  const copyFor = (t: ApiTokenDTO) => ({
    teams: t.teamsReached,
    activeTeamId,
    scoped: t.scoped,
  });

  return (
    <div className="rounded-xl border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableHead
              column="name"
              sort={sorted.sort}
              onSort={sorted.toggle}
            >
              {te("name")}
            </SortableHead>
            <SortableHead
              column="permissions"
              sort={sorted.sort}
              onSort={sorted.toggle}
            >
              {te("permissions")}
            </SortableHead>
            <SortableHead
              column="access"
              sort={sorted.sort}
              onSort={sorted.toggle}
            >
              {te("access")}
            </SortableHead>
            <SortableHead
              column="lastUsed"
              sort={sorted.sort}
              onSort={sorted.toggle}
            >
              {tl("lastUsed")}
            </SortableHead>
            <TableHead className="text-right">
              <span className="max-md:sr-only">{tl("actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody inert={loading || undefined}>
          {sorted.rows.map((t) => {
            const presetId = presetIdFor(t.capabilities);
            const Icon = presetId
              ? TOKEN_PRESET_ICON[presetId]
              : CUSTOM_TOKEN_ICON;
            const granted = t.capabilities.filter((c) => c !== "view").length;
            const sensitive = t.capabilities.some(
              (c) => CAPABILITY_META[c]?.sensitive,
            );
            const scope = scopeLabel(ts, t, names);
            const BadgeIcon = sensitive ? ShieldAlert : Icon;
            const badge = (
              <Badge variant="secondary" className="gap-1">
                <BadgeIcon
                  className="size-3"
                  aria-label={sensitive ? tl("sensitive") : undefined}
                  aria-hidden={!sensitive}
                />
                {presetId
                  ? tp(`${presetId}.name`)
                  : granted === 0
                    ? tl("viewOnly")
                    : tl("permissions", { count: granted })}
              </Badge>
            );
            return (
              <TableRow key={t.id}>
                <TableCell>
                  <Bone loading={loading}>
                    <Link
                      href={`/settings/tokens/${t.id}`}
                      className="font-medium hover:underline"
                    >
                      {t.name}
                    </Link>
                  </Bone>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    <Bone loading={loading}>
                      {`${t.prefix}${"•".repeat(8)}`}
                    </Bone>
                  </p>
                </TableCell>
                <TableCell>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Bone box loading={loading}>
                      {sensitive ? (
                        <SimpleTooltip content={tl("sensitiveHint")}>
                          {badge}
                        </SimpleTooltip>
                      ) : (
                        badge
                      )}
                    </Bone>
                    {t.instanceAdmin && (
                      <Badge variant="outline" className="gap-1">
                        <ServerCog className="size-3" aria-hidden />
                        {te("instanceAdmin")}
                      </Badge>
                    )}
                    {t.mcp && (
                      <SimpleTooltip
                        content={
                          t.oauthClientName ? tl("oauthHint") : tl("mcpHint")
                        }
                      >
                        <Badge variant="outline" className="max-w-40 gap-1">
                          <Bot className="size-3 shrink-0" aria-hidden />
                          <span className="truncate">
                            {t.oauthClientName ?? "MCP"}
                          </span>
                        </Badge>
                      </SimpleTooltip>
                    )}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {loading ? (
                    <Bone>{scope.text}</Bone>
                  ) : !t.scoped ? (
                    scope.text
                  ) : scope.empty ? (
                    <SimpleTooltip content={tl("emptyScopeHint")}>
                      <span className="flex w-fit items-center gap-1 text-amber-500">
                        <FolderTree className="size-3.5" aria-hidden />
                        {scope.text}
                      </span>
                    </SimpleTooltip>
                  ) : (
                    <span className="flex w-fit items-center gap-1">
                      <FolderTree className="size-3.5" aria-hidden />
                      {scope.text}
                    </span>
                  )}
                </TableCell>
                <TableCell
                  className="text-muted-foreground"
                  suppressHydrationWarning
                >
                  <Bone loading={loading}>
                    {t.lastUsedAt ? f.timeAgo(t.lastUsedAt) : tl("neverUsed")}
                  </Bone>
                  {t.expiresAt &&
                    (t.expired ? (
                      <SimpleTooltip content={tl("expiredHint")}>
                        <span className="mt-1 block w-fit text-xs text-amber-500">
                          {tl("expired", { when: f.timeAgo(t.expiresAt) })}
                        </span>
                      </SimpleTooltip>
                    ) : (
                      <span className="mt-1 block text-xs">
                        <Bone loading={loading}>
                          <ReaderTime>
                            {tl("expires", { date: f.date(t.expiresAt) })}
                          </ReaderTime>
                        </Bone>
                      </span>
                    ))}
                </TableCell>
                <TableCell className={`text-right ${ROW_ACTIONS_CELL}`}>
                  <RowActions
                    title={t.name}
                    actions={[
                      {
                        label: tl("edit"),
                        icon: Pencil,
                        href: `/settings/tokens/${t.id}`,
                      },
                      {
                        label: tl("revoke"),
                        icon: Trash2,
                        destructive: true,
                        onSelect: () => setRevoke(t),
                      },
                    ]}
                  >
                    <div className="flex justify-end gap-1">
                      <Button asChild variant="ghost" size="icon-sm">
                        <Link
                          href={`/settings/tokens/${t.id}`}
                          aria-label={tl("editName", { name: t.name })}
                        >
                          <Pencil className="size-4" />
                        </Link>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => setRevoke(t)}
                        aria-label={tl("revokeName", { name: t.name })}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </RowActions>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <ConfirmAction
        open={revoke !== null}
        onOpenChange={(v) => !v && setRevoke(null)}
        title={tr("title")}
        description={
          revoke
            ? tr.rich("body", {
                name: revoke.name,
                strong: (c) => <strong>{c}</strong>,
              })
            : tr("bodyNoName")
        }
        consequence={
          revoke ? revokeDescription(tr, f, copyFor(revoke)) : undefined
        }
        confirmLabel={tr("action")}
        successMessage={tr("done")}
        optimistic
        onConfirm={async () => {
          const id = revoke!.id;
          remove(id);
          const res = await gqlAction(
            `mutation($id: ID!) { revokeToken(id: $id) }`,
            { id },
          );
          if (!res.ok) restore(id);
          router.refresh();
          return res;
        }}
      />
    </div>
  );
}

const SKELETON_TOKENS: ApiTokenDTO[] = [
  "Claude Code",
  "GitHub Actions deploy",
  "Codex CLI",
].map((name, i) => ({
  id: String(i),
  name,
  prefix: "deplo_ab12cd",
  capabilities: ALL_CAPABILITIES.slice(0, 44),
  scoped: false,
  teamIds: [],
  projectIds: [],
  folderIds: [],
  appIds: [],
  teamsReached: [],
  instanceAdmin: false,
  oauthClientName: null,
  mcp: i !== 1,
  expiresAt: "2026-12-04T00:00:00.000Z",
  expired: false,
  lastUsedAt: null,
  createdAt: "",
}));

export function TokensListSkeleton() {
  return (
    <TokensList tokens={SKELETON_TOKENS} names={{}} activeTeamId="" loading />
  );
}
