"use client";

import { LoadingText } from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { useRouter } from "@/lib/nav";
import { ArrowRightLeft, Server as ServerIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { ServerRoleHint } from "@/components/shared/server-role-hint";
import { useServerChoice } from "@/components/teams/team-plan";
import { gqlAction } from "@/lib/graphql-client";
import type { DocsTopic } from "@/lib/docs";
import type { ActionResult } from "@/lib/result";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import { useFormats } from "@/lib/i18n/format";

type MoveServer = { id: string; name: string; isDeploHost: boolean };

export function AppServerCard({
  appId,
  name,
  serverId,
  servers,
  neighbours,
}: {
  appId: string;
  name: string;
  serverId: string;
  servers: MoveServer[];
  neighbours: string[];
}) {
  const t = useTranslations("shared.serverMove");
  return (
    <ServerMoveCard
      name={name}
      serverId={serverId}
      servers={servers}
      neighbours={neighbours}
      verb="Redeploys"
      docs="storage.move"
      successMessage={t("appMoved", { name })}
      move={(to) =>
        gqlAction(
          `mutation($id: ID!, $serverId: ID!) { moveAppToServer(id: $id, serverId: $serverId) { id } }`,
          { id: appId, serverId: to },
        )
      }
    />
  );
}

export function DatabaseServerCard({
  db,
  servers,
  apps = [],
  disabled,
}: {
  db: DatabaseDTO;
  servers: MoveServer[];
  apps?: string[];
  disabled: boolean;
}) {
  const t = useTranslations("shared.serverMove");
  return (
    <ServerMoveCard
      disabled={disabled}
      name={db.name}
      serverId={db.serverId}
      servers={servers}
      neighbours={apps}
      verb="Restarts"
      docs="databases.move"
      successMessage={t("databaseMoved")}
      move={(to) =>
        gqlAction(
          `mutation($id: ID!, $input: UpdateDatabaseInput!) { updateDatabase(id: $id, input: $input) { id } }`,
          {
            id: db.id,
            input: {
              exposedPublicly: db.exposedPublicly,
              exposedPort: db.exposedPublicly ? db.exposedPort : null,
              serverId: to,
            },
          },
        )
      }
    />
  );
}

function ServerMoveCard({
  name,
  serverId,
  servers,
  neighbours = [],
  verb,
  docs,
  successMessage,
  move,
  disabled,
}: {
  disabled?: boolean;
  name: string;
  serverId: string;
  servers: MoveServer[];
  neighbours?: string[];
  verb: "Redeploys" | "Restarts";
  docs: DocsTopic;
  successMessage: string;
  move: (serverId: string) => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("shared.serverMove");
  const f = useFormats();
  const router = useRouter();
  const serverChoice = useServerChoice();
  const selectId = React.useId();
  const targets = servers.filter((s) => s.id !== serverId);
  const [target, setTarget] = React.useState("");
  const current = servers.find((s) => s.id === serverId);
  const currentName = current?.name ?? t("currentFallback");

  if (targets.length === 0 || !serverChoice) return null;

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
        <div className="min-w-56 flex-1 space-y-1">
          <FieldLabel info={t("serverInfo")} docs={docs}>
            {t("server")}
          </FieldLabel>
          <p className="flex items-center gap-2 text-sm">
            <ServerIcon className="size-4 text-muted-foreground" />
            <LoadingText>
              {currentName}
              <ServerRoleHint isDeploHost={current?.isDeploHost} />
            </LoadingText>
          </p>
        </div>
        <ConfirmAction
          trigger={
            <Button variant="outline" size="sm" disabled={disabled}>
              <ArrowRightLeft className="size-4" />
              {t("move")}
            </Button>
          }
          onOpenChange={(open) =>
            setTarget(open && targets.length === 1 ? targets[0].id : "")
          }
          title={t("title", { name })}
          description={t.rich(
            verb === "Redeploys" ? "redeployDescription" : "restartDescription",
            { strong: (c) => <strong>{c}</strong> },
          )}
          consequence={t("consequence", { name, server: currentName })}
          variant="default"
          confirmLabel={t("move")}
          confirmDisabled={!target}
          successMessage={successMessage}
          extra={
            <div className="space-y-2">
              <FieldLabel htmlFor={selectId}>{t("moveTo")}</FieldLabel>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger id={selectId} className="w-full">
                  <SelectValue placeholder={t("pick")} />
                </SelectTrigger>
                <SelectContent>
                  {targets.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      <span className="flex items-center gap-2">
                        <ServerIcon className="size-4 text-muted-foreground" />
                        {s.name}
                        <ServerRoleHint isDeploHost={s.isDeploHost} />
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {neighbours.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {t(verb === "Redeploys" ? "neighbours" : "usedBy", {
                    names: f.list(neighbours),
                    count: neighbours.length,
                    server: currentName,
                  })}
                </p>
              )}
            </div>
          }
          onConfirm={async () => {
            const res = await move(target);
            if (res.ok) router.refresh();
            return res;
          }}
        />
      </CardContent>
    </Card>
  );
}
