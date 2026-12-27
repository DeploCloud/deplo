"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { EmptyState } from "@/components/shared/empty-state";
import { PANEL_BODY_MAX } from "@/components/shared/sliding-panels";
import { DatabaseLogo } from "@/components/storage/database-logo";
import {
  DatabaseLinkForm,
  useConnectedToast,
  type LinkTarget,
} from "@/components/storage/database-link-form";
import { gql, gqlAction } from "@/lib/graphql-client";
import {
  CreateDatabaseForApp,
  type AppNewDatabase,
} from "@/components/env/create-database-for-app";
import { DEFAULT_LINK_KEY, type DatabaseReach } from "@/lib/databases/link";
import { LoadFailed } from "@/components/shared/load-failed";
import type { DatabaseType } from "@/lib/types/database";
import {
  EnvNoDatabasesArt,
  FilteredNoDatabasesArt,
} from "@/components/art/data";

interface Option {
  id: string;
  name: string;
  type: DatabaseType;
  logo: string | null;
  place: string;
  reach: string;
  hint: string | null;
  connectedKeys: string[];
}

export function DatabaseTab({
  appId,
  appKeys,
  active,
  onDone,
}: {
  appId: string;
  appKeys: string[];
  active: boolean;
  onDone: () => void;
}) {
  const t = useTranslations("env.databaseTab");
  const connectedToast = useConnectedToast();
  const router = useRouter();
  const [options, setOptions] = React.useState<Option[] | null>(null);
  const [create, setCreate] = React.useState<AppNewDatabase | null>(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!active || options || error) return;
    let alive = true;
    gql<{
      appDatabaseOptions: Option[];
      appNewDatabase: AppNewDatabase | null;
    }>(
      /* GraphQL */ `
        query ($appId: ID!) {
          appNewDatabase(appId: $appId) {
            appName
            appLogo
            serverId
            place
            environment
            canExposePorts
            needsDedicatedIp {
              upgradeUrl
            }
          }
          appDatabaseOptions(appId: $appId) {
            id
            name
            type
            logo
            place
            reach
            hint
            connectedKeys
          }
        }
      `,
      { appId },
    )
      .then((d) => {
        if (!alive) return;
        setCreate(d.appNewDatabase);
        setOptions(d.appDatabaseOptions);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [appId, active, options, error]);

  const targets = options?.map((o): LinkTarget => ({
    id: o.id,
    name: o.name,
    logo: <DatabaseLogo type={o.type} logo={o.logo} size={28} />,
    place: o.place,
    reach: o.reach.replace(/_/g, "-") as DatabaseReach,
    hint: o.hint,
    defaultKey: DEFAULT_LINK_KEY[o.type],
    takenKeys: appKeys,
    connectedKeys: o.connectedKeys,
  }));

  return (
    <DatabaseLinkForm
      targets={error ? [] : (targets ?? null)}
      noun="database"
      bodyClassName={PANEL_BODY_MAX}
      searchAction={
        create && (
          <CreateDatabaseForApp
            appId={appId}
            target={create}
            takenKeys={appKeys}
            onCreated={onDone}
          />
        )
      }
      empty={
        error ? (
          <LoadFailed error={error} onRetry={() => setError("")} />
        ) : create ? (
          <EmptyState
            graphic={<EnvNoDatabasesArt />}
            title={t("emptyTitle")}
            description={t("emptyDescription", { app: create.appName })}
            className="py-10"
          />
        ) : (
          <EmptyState
            graphic={<FilteredNoDatabasesArt />}
            title={t("noneTitle")}
            description={t("noneDescription")}
            className="py-10"
          />
        )
      }
      onCancel={onDone}
      onConnect={async (databaseId, key) => {
        const res = await gqlAction(
          /* GraphQL */ `
            mutation ($appId: ID!, $databaseId: ID!, $key: String!) {
              connectDatabase(appId: $appId, databaseId: $databaseId, key: $key)
            }
          `,
          { appId, databaseId, key },
        );
        if (res.ok) {
          onDone();
          connectedToast(
            t("connected", {
              name: options?.find((o) => o.id === databaseId)?.name ?? "",
            }),
            appId,
          );
          router.refresh();
        }
        return res;
      }}
    />
  );
}
