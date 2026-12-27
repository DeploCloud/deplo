"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Play, Square, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { gqlAction } from "@/lib/graphql-client";
import { CapabilityTip, useAppCan } from "@/components/apps/app-capabilities";
import { useLiveDatabaseStatus } from "@/components/storage/database-live-status";
import type { DatabaseStatus } from "@/lib/types/database";
import { useAction } from "@/lib/use-graphql";
import { Spinner } from "@/components/ui/spinner";

export function DatabaseControls({
  id,
  status: serverStatus,
}: {
  id: string;
  status: DatabaseStatus;
}) {
  const t = useTranslations("databases.controls");
  const ta = useTranslations("databases.actions");
  const ts = useTranslations("shared.status");
  const router = useRouter();
  const [, startAction] = useAction();
  const status = useLiveDatabaseStatus(serverStatus);
  const provisioning = status === "provisioning";
  const running = status === "running";
  const canControl = useAppCan("control_databases");

  function act(mutation: string, success: string) {
    startAction(async () => {
      const res = await gqlAction(mutation, { id });
      if (res.ok) {
        toast.success(success);
        router.refresh();
      } else toast.error(res.error);
    });
  }

  if (provisioning) {
    return (
      <Button variant="outline" size="sm" disabled>
        <Spinner className="size-4" />
        {ts("provisioning")}
      </Button>
    );
  }

  if (!canControl) {
    const Icon = running ? Square : Play;
    return (
      <>
        <CapabilityTip cap="control_databases">
          <Button variant="outline" size="sm" disabled>
            <Icon className="size-4" />
            {running ? ta("stop") : ta("start")}
          </Button>
        </CapabilityTip>
        <CapabilityTip cap="control_databases">
          <Button variant="outline" size="sm" disabled>
            <RotateCw className="size-4" />
            {ta("restart")}
          </Button>
        </CapabilityTip>
      </>
    );
  }

  return (
    <>
      {running ? (
        <SimpleTooltip content={t("stopTip")}>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              act(
                `mutation($id: ID!) { setDatabaseRunning(id: $id, running: false) { id } }`,
                t("stopped"),
              )
            }
          >
            <Square className="size-4" />
            {ta("stop")}
          </Button>
        </SimpleTooltip>
      ) : (
        <SimpleTooltip content={t("startTip")}>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              act(
                `mutation($id: ID!) { setDatabaseRunning(id: $id, running: true) { id } }`,
                t("started"),
              )
            }
          >
            <Play className="size-4" />
            {ta("start")}
          </Button>
        </SimpleTooltip>
      )}
      <SimpleTooltip content={t("restartTip")}>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            act(
              `mutation($id: ID!) { restartDatabase(id: $id) { id } }`,
              t("restarted"),
            )
          }
          disabled={!running}
        >
          <RotateCw className="size-4" />
          {ta("restart")}
        </Button>
      </SimpleTooltip>
    </>
  );
}
