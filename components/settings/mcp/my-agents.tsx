"use client";

import * as React from "react";
import { Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";

import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { RowActions } from "@/components/shared/row-actions";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { gqlAction } from "@/lib/graphql-client";
import { useRouter } from "@/lib/nav";
import type { MyMcpAgentDTO } from "@/lib/data/mcp/clients";
import { AGENTS } from "./agents";
import { AgentMark } from "./connect-wizard/agent-picker";
import { RobotMark } from "./robot-mark";
import { useFormats } from "@/lib/i18n/format";

const OTHER = AGENTS.find((a) => a.id === "other")!;

// Most visits come back to see what is connected, so the bone is the button.
export function MyAgentsSkeleton() {
  const t = useTranslations("mcp.mine");
  return (
    <Bone box>
      <Button variant="outline" size="sm" disabled aria-hidden>
        <RobotMark />
        {t("count", { count: 2 })}
      </Button>
    </Bone>
  );
}

export function MyAgents({ agents }: { agents: MyMcpAgentDTO[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [removing, setRemoving] = React.useState<MyMcpAgentDTO | null>(null);
  const { visible, remove, restore } = useOptimisticRemove(agents, (a) => a.id);
  const count = visible.length;
  const t = useTranslations("mcp.mine");
  const tc = useTranslations("common");

  return (
    <>
      {count === 0 ? (
        <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <RobotMark />
          {t("none")}
        </span>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          <RobotMark />
          {t("count", { count })}
        </Button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {t.rich("description", {
                strong: (c) => <strong>{c}</strong>,
              })}
            </DialogDescription>
          </DialogHeader>
          {count === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noneYet")}</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              {visible.map((a) => (
                <AgentRow
                  key={a.id}
                  agent={a}
                  onRemove={() => setRemoving(a)}
                />
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmAction
        open={removing !== null}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={t("removeTitle", { name: removing?.name ?? "" })}
        description={t.rich("removeBody", {
          name: removing?.name ?? "",
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={t("removeConsequence")}
        confirmLabel={tc("remove")}
        successMessage={t("removed")}
        optimistic
        onConfirm={async () => {
          const id = removing!.id;
          remove(id);
          const res = await gqlAction(
            /* GraphQL */ `
              mutation RemoveMcpAgent($id: ID!) {
                revokeToken(id: $id)
              }
            `,
            { id },
          );
          if (!res.ok) restore(id);
          router.refresh();
          return res;
        }}
      />
    </>
  );
}

function AgentRow({
  agent,
  onRemove,
}: {
  agent: MyMcpAgentDTO;
  onRemove: () => void;
}) {
  const t = useTranslations("mcp.mine");
  const tc = useTranslations("common");
  const tl = useTranslations("tokens.list");
  const f = useFormats();
  const edit = tl("edit");
  const def =
    AGENTS.find((d) => d.id === agent.agent) ??
    AGENTS.find((d) => d.label === agent.name) ??
    OTHER;
  return (
    <li className="flex items-center gap-3 p-3">
      <AgentMark agent={def} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{agent.name}</p>
        <p
          className="mt-1 truncate text-xs text-muted-foreground"
          suppressHydrationWarning
        >
          {agent.lastUsedAt
            ? t("lastUsed", { when: f.timeAgo(agent.lastUsedAt) })
            : t("notUsed")}
        </p>
      </div>
      <RowActions
        title={agent.name}
        actions={[
          { label: edit, icon: Pencil, href: `/settings/tokens/${agent.id}` },
          {
            label: tc("remove"),
            icon: Trash2,
            destructive: true,
            onSelect: onRemove,
          },
        ]}
      >
        <Button variant="outline" size="sm" asChild>
          <Link href={`/settings/tokens/${agent.id}`}>
            <Pencil className="size-3.5" />
            {edit}
          </Link>
        </Button>
        <SimpleTooltip content={tc("remove")}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("removeName", { name: agent.name })}
            className="text-muted-foreground hover:text-destructive"
            onClick={onRemove}
          >
            <Trash2 className="size-4" />
          </Button>
        </SimpleTooltip>
      </RowActions>
    </li>
  );
}
