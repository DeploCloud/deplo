"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { useTranslations } from "next-intl";
import { KeyRound, Eye } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { RevealInput } from "@/components/ui/password-field";
import { FieldLabel } from "@/components/ui/info-tip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { CopyButton } from "@/components/shared/copy-button";
import {
  useDatabaseExposure,
  ExposureSwitch,
  ExposurePortRow,
  type NeedsDedicatedIp,
} from "@/components/storage/database-exposure";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";
import { ChangedDot } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import type { DatabaseDTO } from "@/lib/data/databases/rows";

export function DatabaseConnectionSettings({
  db,
  canExposePorts,
  canConfigure,
  needsDedicatedIp,
}: {
  db: DatabaseDTO;
  canExposePorts: boolean;
  canConfigure: boolean;
  needsDedicatedIp?: NeedsDedicatedIp;
}) {
  return (
    <div className="flex flex-col gap-6">
      <ExposureCard
        db={db}
        canExposePorts={canExposePorts}
        canConfigure={canConfigure}
        needsDedicatedIp={needsDedicatedIp}
      />
      <CapabilityFieldset cap="configure_databases">
        <RotatePasswordCard db={db} />
      </CapabilityFieldset>
    </div>
  );
}

function ExposureCard({
  db,
  canExposePorts,
  canConfigure,
  needsDedicatedIp,
}: {
  db: DatabaseDTO;
  canExposePorts: boolean;
  canConfigure: boolean;
  needsDedicatedIp?: NeedsDedicatedIp;
}) {
  const t = useTranslations("databases.connectionSettings");
  const te = useTranslations("databases.exposure");
  const exposure = useDatabaseExposure(db);

  return (
    <Card id="db-exposure">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("network")}
          <ChangedDot show={exposure.dirty} />
        </CardTitle>
        <CardDescription>{t("networkDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-3 rounded-xl border border-border p-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">{te("exposePublicly")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {te("exposeHint")}
              </p>
            </div>
            <ExposureSwitch
              checked={exposure.exposed}
              onCheckedChange={exposure.setExposed}
              canExposePorts={canExposePorts}
              canConfigure={canConfigure}
              needsDedicatedIp={needsDedicatedIp}
            />
          </div>
          {exposure.exposed && (
            <ExposurePortRow
              exposure={exposure}
              canExposePorts={canExposePorts}
              canConfigure={canConfigure}
              serverId={db.serverId}
            />
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function RotatePasswordCard({ db }: { db: DatabaseDTO }) {
  const t = useTranslations("databases.connectionSettings");
  const router = useRouter();
  const [custom, setCustom] = React.useState("");
  const passwordId = React.useId();
  const [newConn, setNewConn] = React.useState<string | null>(null);
  const running = db.status === "running";

  async function rotate() {
    const res = await gqlAction<{ rotateDatabasePassword: string }, string>(
      `mutation($id: ID!, $password: String) { rotateDatabasePassword(id: $id, password: $password) }`,
      { id: db.id, password: custom.trim() || null },
      (d) => d.rotateDatabasePassword,
    );
    if (res.ok && res.data) {
      setNewConn(res.data);
      setCustom("");
      router.refresh();
    }
    return res;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-4 text-muted-foreground" />
          {t("rotate")}
        </CardTitle>
        <CardDescription>{t("rotateDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1.5">
          <FieldLabel
            htmlFor={passwordId}
            info={t("newPasswordInfo")}
            docs="databases.password"
          >
            {t("newPassword")}
          </FieldLabel>
          <RevealInput
            id={passwordId}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder={t("newPasswordPlaceholder")}
            autoComplete="new-password"
            className="font-mono"
            disabled={!running}
          />
        </div>
        {newConn && (
          <div className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Eye className="size-3.5" />
              {t("newConnection")}
            </p>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-2.5 py-1.5">
              <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
                {newConn}
              </code>
              <CopyButton value={newConn} />
            </div>
          </div>
        )}
      </CardContent>
      <CardFooter className="justify-end">
        <ConfirmAction
          trigger={
            <Button disabled={!running} variant="outline">
              {t("rotate")}
            </Button>
          }
          title={t("rotateConfirmTitle", { name: db.name })}
          description={t("rotateConfirmBody")}
          confirmLabel={t("rotate")}
          variant="default"
          successMessage={t("rotated")}
          onConfirm={rotate}
        />
      </CardFooter>
    </Card>
  );
}
