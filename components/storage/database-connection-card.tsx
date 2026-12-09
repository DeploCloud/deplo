"use client";

import * as React from "react";
import { Lock, Server as ServerIcon, Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useGraphqlMutation } from "@/lib/use-graphql";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { ChangedDot } from "@/components/shared/save-bar/save-bar";
import { SettingsShortcut } from "@/components/shared/settings-shortcut";
import { InfoTip } from "@/components/ui/info-tip";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { DisconnectAppsDialog } from "@/components/storage/disconnect-apps-dialog";
import { DatabaseConnectionString } from "@/components/storage/database-connection-string";
import {
  useDatabaseExposure,
  ExposureSwitch,
  ExposurePortRow,
} from "@/components/storage/database-exposure";
import { DB_NAMES, ENGINE_CREDS } from "@/components/storage/db-engines";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import { formatHostPort } from "@/lib/host-address";
import {
  EnvironmentCombobox,
  NO_ENVIRONMENT,
  type EnvironmentOption,
} from "./environment-combobox";
import { useFormats } from "@/lib/i18n/format";

export function DatabaseConnectionCard({
  db,
  serverHost,
  serverName,
  canReveal,
  canConfigure,
  canExposePorts,
  environmentLabel,
  environments = [],
  connectedApps = [],
}: {
  db: DatabaseDTO;
  serverHost: string;
  serverName: string;
  canReveal: boolean;
  canConfigure: boolean;
  canExposePorts: boolean;
  environmentLabel?: string | null;
  environments?: EnvironmentOption[];
  // Names of the apps connected to it: while there are any, the environment is locked.
  connectedApps?: string[];
}) {
  const t = useTranslations("databases.connection");
  const tc = useTranslations("databases.card");
  const tf = useTranslations("databases.fields");
  const tn = useTranslations("shell.nav.label");
  const te = useTranslations("databases.environment");
  const f = useFormats();
  const exposure = useDatabaseExposure(db);
  const creds = ENGINE_CREDS[db.type];
  const internal = `${db.host}:${db.port}`;
  const published =
    db.exposedPublicly && db.exposedPort && serverHost
      ? formatHostPort(serverHost, db.exposedPort)
      : null;

  return (
    <Card id="db-exposure">
      <ConnectionHeader changed={exposure.dirty}>
        <SettingsShortcut
          href={`/storage/databases/${db.id}/settings/connection`}
          label={t("settings")}
          className="-mt-1"
        />
      </ConnectionHeader>
      <CardContent className="space-y-5">
        <DatabaseConnectionString
          id={db.id}
          masked={db.connectionStringMasked}
          canReveal={canReveal}
        />

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="min-w-0">
            <AddressLabel
              label={tc("internal")}
              info={
                environmentLabel
                  ? t("internalIn", {
                      environment: environmentLabel,
                      server: serverName,
                    })
                  : t("internalOutside", { server: serverName })
              }
            />
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
              <code className="truncate font-mono text-sm">{internal}</code>
              <CopyButton value={internal} />
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <AddressLabel
                  label={tc("public")}
                  warning={exposure.exposed ? t("unencrypted") : undefined}
                />
                {published ? (
                  <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                    <code className="truncate font-mono text-sm">
                      {published}
                    </code>
                    <CopyButton value={published} />
                  </div>
                ) : (
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {t("notPublished")}
                  </p>
                )}
              </div>
              <ExposureSwitch
                checked={exposure.exposed}
                onCheckedChange={exposure.setExposed}
                canExposePorts={canExposePorts}
                canConfigure={canConfigure}
              />
            </div>
          </div>

          {exposure.exposed && (
            <div className="min-w-0">
              <ExposurePortRow
                exposure={exposure}
                canExposePorts={canExposePorts}
                canConfigure={canConfigure}
              />
            </div>
          )}
        </div>

        <dl className="grid grid-cols-2 items-start gap-x-6 gap-y-4 border-t border-border pt-4 text-sm lg:grid-cols-3">
          <Field label={tf("engine")}>
            {DB_NAMES[db.type] ?? db.type} · v{db.version}
          </Field>
          {creds.username && (
            <Field label={tf("username")}>
              <code className="font-mono text-xs">{db.username}</code>
            </Field>
          )}
          {creds.dbName && (
            <Field label={t("database")}>
              <code className="font-mono text-xs">{db.dbName}</code>
            </Field>
          )}
          <Field label={tf("server")}>
            <span className="flex items-center gap-1">
              <ServerIcon className="size-3.5 text-muted-foreground" />
              {serverName}
            </span>
          </Field>
          <Field
            label={tn("environment")}
            info={t("environmentInfo", { server: serverName })}
          >
            <EnvironmentPicker
              value={db.environmentId ?? null}
              environments={environments}
              canConfigure={canConfigure}
              databaseId={db.id}
              databaseName={db.name}
              connectedApps={connectedApps}
              label={environmentLabel ?? te("none")}
            />
          </Field>
          <Field label={t("created")}>{f.timeAgoShort(db.createdAt)}</Field>
        </dl>
      </CardContent>
    </Card>
  );
}

function ConnectionHeader({
  changed = false,
  children,
}: {
  changed?: boolean;
  children: React.ReactNode;
}) {
  const tn = useTranslations("shell.nav.label");
  return (
    <CardHeader className="flex-row items-start justify-between space-y-0">
      <CardTitle className="flex w-fit items-center gap-2 text-base">
        {tn("connection")}
        <ChangedDot show={changed} />
      </CardTitle>
      {children}
    </CardHeader>
  );
}

export function DatabaseConnectionCardSkeleton() {
  const t = useTranslations("databases.connection");
  const tc = useTranslations("databases.card");
  const tf = useTranslations("databases.fields");
  const tn = useTranslations("shell.nav.label");
  return (
    <Card>
      <ConnectionHeader>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled
          className="-mt-1"
          aria-label={t("settings")}
        >
          <Settings className="size-4" />
        </Button>
      </ConnectionHeader>
      <CardContent className="space-y-5">
        <Bone box className="w-full">
          <DatabaseConnectionString
            id=""
            masked="postgres://user:••••••@db-name:5432"
            className="w-full"
          />
        </Bone>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="min-w-0">
            <AddressLabel
              label={tc("internal")}
              info={t("skeletonInternalInfo")}
            />
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
              <Bone box>
                <code className="truncate font-mono text-sm">db-name:5432</code>
                <CopyButton value="" />
              </Bone>
            </div>
          </div>
          <div className="min-w-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <AddressLabel label={tc("public")} />
                <p className="mt-0.5 text-sm text-muted-foreground">
                  <Bone>{t("notPublished")}</Bone>
                </p>
              </div>
              <Bone box className="rounded-full">
                <Switch checked={false} disabled />
              </Bone>
            </div>
          </div>
        </div>
        <dl className="grid grid-cols-2 items-start gap-x-6 gap-y-4 border-t border-border pt-4 text-sm lg:grid-cols-3">
          <Field label={tf("engine")}>
            <Bone>PostgreSQL · v17</Bone>
          </Field>
          <Field label={tf("username")}>
            <code className="font-mono text-xs">
              <Bone>username</Bone>
            </code>
          </Field>
          <Field label={t("database")}>
            <code className="font-mono text-xs">
              <Bone>database</Bone>
            </code>
          </Field>
          <Field label={tf("server")}>
            <span className="flex items-center gap-1">
              <ServerIcon className="size-3.5 text-muted-foreground" />
              <Bone>server-name</Bone>
            </span>
          </Field>
          <Field label={tn("environment")} info={t("skeletonEnvironmentInfo")}>
            <div className="mt-1">
              <Bone box className="w-full">
                <EnvironmentCombobox
                  value={NO_ENVIRONMENT}
                  environments={[]}
                  onChange={() => {}}
                  disabled
                />
              </Bone>
            </div>
          </Field>
          <Field label={t("created")}>
            <Bone>4mo ago</Bone>
          </Field>
        </dl>
      </CardContent>
    </Card>
  );
}

function AddressLabel({
  label,
  info,
  warning,
}: {
  label: string;
  info?: string;
  warning?: string;
}) {
  const t = useTranslations("databases.connection");
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {label}
      {info && <InfoTip content={info} side="right" />}
      {warning && (
        <InfoTip
          tone="warning"
          side="right"
          label={t("encryptionWarning")}
          content={warning}
        />
      )}
    </p>
  );
}

function Field({
  label,
  info,
  children,
}: {
  label: string;
  info?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {label}
        {info && <InfoTip content={info} side="right" />}
      </dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

function EnvironmentPicker({
  value,
  environments,
  canConfigure,
  databaseId,
  databaseName,
  connectedApps,
  label,
}: {
  value: string | null;
  environments: EnvironmentOption[];
  canConfigure: boolean;
  databaseId: string;
  databaseName: string;
  connectedApps: string[];
  label: string;
}) {
  const t = useTranslations("databases.connection");
  const [lockOpen, setLockOpen] = React.useState(false);
  const { run, pending, error } = useGraphqlMutation(/* GraphQL */ `
    mutation ($id: ID!, $environmentId: ID) {
      moveDatabaseToEnvironment(id: $id, environmentId: $environmentId)
    }
  `);
  React.useEffect(() => {
    if (error) toast.error(error);
  }, [error]);
  if (!canConfigure || environments.length === 0)
    return <p className="truncate text-sm">{label}</p>;
  if (connectedApps.length > 0)
    return (
      <div className="mt-1">
        <SimpleTooltip content={t("locked")}>
          <Button
            variant="outline"
            className="w-full justify-start gap-2 font-normal"
            onClick={() => setLockOpen(true)}
          >
            <Lock className="size-3.5 text-muted-foreground" />
            <span className="truncate">{label}</span>
          </Button>
        </SimpleTooltip>
        <DisconnectAppsDialog
          open={lockOpen}
          onOpenChange={setLockOpen}
          databaseId={databaseId}
          databaseName={databaseName}
          apps={connectedApps}
        />
      </div>
    );
  return (
    <div className="mt-1">
      <EnvironmentCombobox
        value={value ?? NO_ENVIRONMENT}
        disabled={pending}
        environments={environments}
        onChange={(next) =>
          void run({
            id: databaseId,
            environmentId: next === NO_ENVIRONMENT ? null : next,
          })
        }
      />
    </div>
  );
}
