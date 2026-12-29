"use client";

import * as React from "react";
import { Server } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ServerRoleHint } from "@/components/shared/server-role-hint";
import { type DestinationServerOption } from "./create-destination";

export function S3KeyFields({
  accessKey,
  secretKey,
  onAccessKey,
  onSecretKey,
  placeholder,
}: {
  accessKey: string;
  secretKey: string;
  onAccessKey: React.ChangeEventHandler<HTMLInputElement>;
  onSecretKey: React.ChangeEventHandler<HTMLInputElement>;
  placeholder?: string;
}) {
  const t = useTranslations("backups.create");
  const id = React.useId();
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${id}-access`}>{t("accessKey")}</Label>
        <Input
          id={`${id}-access`}
          value={accessKey}
          onChange={onAccessKey}
          placeholder={placeholder}
          className="font-mono text-xs"
          autoComplete="off"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-secret`}>{t("secretKey")}</Label>
        <Input
          id={`${id}-secret`}
          type="password"
          value={secretKey}
          onChange={onSecretKey}
          placeholder={placeholder}
          className="font-mono text-xs"
          autoComplete="off"
        />
      </div>
    </>
  );
}

export function ServerFields({
  servers,
  serverId,
  onServerChange,
}: {
  servers: DestinationServerOption[];
  serverId: string;
  onServerChange: (v: string) => void;
}) {
  const t = useTranslations("backups.create");
  if (servers.length === 0) {
    return (
      <p className="rounded-xl border border-border bg-surface p-3 text-xs text-muted-foreground">
        {t("noServer")}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <FieldLabel info={t("serverInfo")} docs="backups.destinations">
        {t("server")}
      </FieldLabel>
      <Select value={serverId} onValueChange={onServerChange}>
        <SelectTrigger>
          <SelectValue placeholder={t("selectServer")} />
        </SelectTrigger>
        <SelectContent>
          {servers.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              <span className="flex items-center gap-2">
                <Server className="size-4 text-muted-foreground" />
                {s.name}
                <ServerRoleHint isDeploHost={s.isDeploHost} />
                {s.storageOnly && (
                  <Badge variant="muted" className="text-[10px] font-normal">
                    {t("storageOnly")}
                  </Badge>
                )}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
