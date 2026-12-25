"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldLabel, InfoTip } from "@/components/ui/info-tip";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { RevealInput } from "@/components/ui/password-field";
import { Combobox } from "@/components/shared/combobox";
import { AdvancedSection } from "@/components/apps/wizard/advanced-section";
import { gqlAction } from "@/lib/graphql-client";
import { generatePassword } from "@/lib/password-policy";
import type { DatabaseType } from "@/lib/types/database";
import { CREATABLE_DB_TYPES as TYPES, ENGINE_CREDS } from "./db-engines";
import { DatabaseLogo } from "./database-logo";
import { DbVersionInput } from "./db-version-input";

// The fields every "create a database" dialog shares: name, engine, credentials and public access.
// `suggestName` fills the name and keeps it in step with the engine until someone types over it.
export function useDatabaseFields(
  suggestName?: (type: DatabaseType) => string,
) {
  const [name, setName] = React.useState(suggestName?.("postgres") ?? "");
  const [type, setType] = React.useState<DatabaseType>("postgres");
  const [version, setVersion] = React.useState(
    TYPES.find((t) => t.id === "postgres")!.versions[0],
  );
  const [username, setUsername] = React.useState("");
  const [dbName, setDbName] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [exposed, setExposed] = React.useState(false);
  const [port, setPort] = React.useState("");
  const creds = ENGINE_CREDS[type];
  const parsedPort = Number.parseInt(port, 10);
  const portValid =
    Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535;

  function onTypeChange(v: string) {
    const t = v as DatabaseType;
    if (suggestName && name === suggestName(type)) setName(suggestName(t));
    setType(t);
    setVersion(TYPES.find((x) => x.id === t)!.versions[0]);
    setUsername("");
    setDbName("");
    setPassword("");
    setShowPassword(false);
  }

  /** What createDatabase takes from these fields; `public` is false where a port cannot be published. */
  function values(canPublish: boolean) {
    return {
      name: name.trim(),
      type,
      version,
      username: creds.username && username.trim() ? username.trim() : null,
      dbName: creds.dbName && dbName.trim() ? dbName.trim() : null,
      password: creds.password && password ? password : null,
      exposedPublicly: exposed && canPublish,
      exposedPort: exposed && canPublish ? parsedPort : null,
    };
  }

  type Snapshot = ReturnType<typeof snapshot>;
  function snapshot() {
    return {
      name,
      type,
      version,
      username,
      dbName,
      password,
      showPassword,
      exposed,
      port,
    };
  }
  function restore(s: Snapshot) {
    setName(s.name);
    setType(s.type);
    setVersion(s.version);
    setUsername(s.username);
    setDbName(s.dbName);
    setPassword(s.password);
    setShowPassword(s.showPassword);
    setExposed(s.exposed);
    setPort(s.port);
  }
  function reset() {
    setName(suggestName?.(type) ?? "");
    setUsername("");
    setDbName("");
    setPassword("");
    setShowPassword(false);
    setExposed(false);
    setPort("");
  }

  return {
    name,
    setName,
    type,
    version,
    setVersion,
    username,
    setUsername,
    dbName,
    setDbName,
    password,
    setPassword,
    showPassword,
    setShowPassword,
    exposed,
    setExposed,
    port,
    setPort,
    creds,
    portValid,
    onTypeChange,
    values,
    snapshot,
    restore,
    reset,
  };
}

export type DatabaseFields = ReturnType<typeof useDatabaseFields>;

export function DatabaseNameAndEngine({ f }: { f: DatabaseFields }) {
  const t = useTranslations("databases.fields");
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="db-name">{t("name")}</Label>
        <Input
          id="db-name"
          value={f.name}
          onChange={(e) => f.setName(e.target.value)}
          placeholder={t("namePlaceholder")}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <Label htmlFor="db-engine">{t("engine")}</Label>
          <Combobox
            id="db-engine"
            items={TYPES}
            value={f.type}
            onChange={f.onTypeChange}
            getKey={(t) => t.id}
            matches={(t, q) =>
              t.id.includes(q) || t.name.toLowerCase().includes(q)
            }
            displayValue={(t) => t.name}
            renderLeading={(t) => <DatabaseLogo type={t.id} size={16} />}
            renderOption={(t) => (
              <span className="flex items-center gap-2 text-sm">
                <DatabaseLogo type={t.id} size={16} />
                {t.name}
              </span>
            )}
            placeholder={t("enginePlaceholder")}
            searchPlaceholder={t("searchEngines")}
            emptyLabel={() => t("noEngine")}
          />
        </div>
        <div className="space-y-2">
          <FieldLabel info={t("versionInfo")} docs="databases.engine">
            {t("version")}
          </FieldLabel>
          <DbVersionInput
            engine={f.type}
            value={f.version}
            onChange={f.setVersion}
          />
        </div>
      </div>
    </>
  );
}

// Credentials and public access: optional, so they wait under Advanced.
export function DatabaseAdvanced({
  f,
  serverId,
  canExposePorts,
}: {
  f: DatabaseFields;
  /** Null when Deplo picks the server, "" when there is none. */
  serverId: string | null;
  canExposePorts: boolean;
}) {
  const t = useTranslations("databases.fields");
  const custom = !!(f.username.trim() || f.dbName.trim() || f.password);
  const summary = [
    custom ? t("customCredentials") : t("generatedCredentials"),
    f.exposed
      ? f.port
        ? t("publicOnPort", { port: f.port })
        : t("public")
      : t("private"),
  ].join(" · ");
  return (
    <AdvancedSection summary={summary}>
      <DatabaseCredentials f={f} />
      <DatabaseExpose
        f={f}
        serverId={serverId}
        canExposePorts={canExposePorts}
      />
    </AdvancedSection>
  );
}

function DatabaseCredentials({ f }: { f: DatabaseFields }) {
  const t = useTranslations("databases.fields");
  const tc = useTranslations("common");
  const ta = useTranslations("databases.actions");
  const { creds } = f;
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        {t("credentials")}
        <InfoTip content={t("credentialsInfo")} />
      </p>
      {creds.username && (
        <div className="space-y-1.5">
          <Label htmlFor="db-user">{t("username")}</Label>
          <Input
            id="db-user"
            value={f.username}
            onChange={(e) => f.setUsername(e.target.value)}
            placeholder={creds.userDefault}
            autoComplete="off"
            className="font-mono"
          />
        </div>
      )}
      {creds.dbName && (
        <div className="space-y-1.5">
          <Label htmlFor="db-dbname">{t("databaseName")}</Label>
          <Input
            id="db-dbname"
            value={f.dbName}
            onChange={(e) => f.setDbName(e.target.value)}
            placeholder={`db-${f.name || t("namePlaceholder")}`}
            autoComplete="off"
            className="font-mono"
          />
        </div>
      )}
      {creds.password && (
        <div className="space-y-1.5">
          <Label htmlFor="db-pass">{tc("password.label")}</Label>
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <RevealInput
                id="db-pass"
                value={f.password}
                onChange={(e) => f.setPassword(e.target.value)}
                visible={f.showPassword}
                onVisibleChange={f.setShowPassword}
                placeholder={t("passwordPlaceholder")}
                autoComplete="new-password"
                className="font-mono"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                f.setPassword(generatePassword());
                f.setShowPassword(true);
              }}
            >
              {ta("generate")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function DatabaseExpose({
  f,
  serverId,
  canExposePorts,
}: {
  f: DatabaseFields;
  serverId: string | null;
  canExposePorts: boolean;
}) {
  const t = useTranslations("databases.fields");
  const te = useTranslations("databases.exposure");
  const ta = useTranslations("databases.actions");
  const ts = useTranslations("appSettings");
  const [generating, startGenerating] = React.useTransition();

  function generatePort() {
    if (serverId === "") return;
    startGenerating(async () => {
      const res = await gqlAction<{ generateAvailableDbPort: number }, number>(
        `mutation($serverId: ID) { generateAvailableDbPort(serverId: $serverId) }`,
        { serverId },
        (d) => d.generateAvailableDbPort,
      );
      if (res.ok) f.setPort(String(res.data));
      else toast.error(res.error);
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium">{te("exposePublicly")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {te("exposeHint")}
          </p>
        </div>
        {canExposePorts ? (
          <Switch checked={f.exposed} onCheckedChange={f.setExposed} />
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0}>
                <Switch checked={false} disabled />
              </span>
            </TooltipTrigger>
            <TooltipContent>{te("noPublishPermission")}</TooltipContent>
          </Tooltip>
        )}
      </div>
      {f.exposed && (
        <div className="space-y-1.5">
          <FieldLabel
            htmlFor="db-port"
            info={t("hostPortInfo")}
            docs="databases.hostPort"
          >
            {te("hostPort")}
          </FieldLabel>
          <div className="flex gap-2">
            <Input
              id="db-port"
              inputMode="numeric"
              value={f.port}
              onChange={(e) => f.setPort(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder={ts("example", { value: "25432" })}
              aria-invalid={f.port !== "" && !f.portValid}
            />
            <Button
              type="button"
              variant="outline"
              onClick={generatePort}
              disabled={generating || serverId === ""}
            >
              {generating ? ta("finding") : ta("generate")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
