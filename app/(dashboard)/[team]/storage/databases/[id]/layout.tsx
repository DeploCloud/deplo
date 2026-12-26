import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { logoSrc } from "@/lib/apps/logo-src";
import { notFound } from "next/navigation";
import { getDatabase } from "@/lib/data/databases/rows";
import { truncate } from "@/lib/utils";
import {
  DatabaseLiveStatusProvider,
  type LiveDatabase,
} from "@/components/storage/database-live-status";
import { DatabaseRuntimeShare } from "@/components/storage/use-database-runtime";
import { hasCapability, reachableCapabilities } from "@/lib/membership";
import { DbNavSync } from "@/components/storage/db-nav-store";
import { DetailFrame } from "@/components/layout/detail-frame";
import { DatabaseHeader } from "@/components/storage/database-header";
import { getPublicBrand } from "@/lib/data/branding/store";

const DB_TITLE_MAX = 24;

export async function generateMetadata(
  props: LayoutProps<"/[team]/storage/databases/[id]">,
): Promise<Metadata> {
  const { id } = await props.params;
  const db = await getDatabase(id).catch(() => null);
  if (!db) {
    const t = await getTranslations("databases.layout");
    return { title: t("fallbackTitle") };
  }
  const tn = await getTranslations("shell.nav.label");
  const name = truncate(db.name, DB_TITLE_MAX);
  const brand = (await getPublicBrand()).name;
  return {
    title: {
      template: `${name} - %s - ${brand}`,
      default: `${name} - ${tn("overview")} - ${brand}`,
    },
  };
}

export default async function DatabaseLayout(
  props: LayoutProps<"/[team]/storage/databases/[id]">,
) {
  const { id } = await props.params;
  const [db, canConfigure, canDelete, capabilities] = await Promise.all([
    getDatabase(id),
    hasCapability("configure_databases"),
    hasCapability("delete_databases"),
    reachableCapabilities(),
  ]);
  if (!db) notFound();
  const logo = logoSrc("database", db.id, db.logo);
  const tn = await getTranslations("shell.nav.label");

  const initialLive: LiveDatabase = {
    id: db.id,
    name: db.name,
    status: db.status,
    restartLoopStoppedAt: db.restartLoopStoppedAt,
  };

  return (
    <DatabaseLiveStatusProvider key={db.id} initial={initialLive}>
      <DatabaseRuntimeShare databaseId={db.id}>
        <DbNavSync
          id={db.id}
          cronsEnabled={db.cronEnabled}
          logo={logo}
          type={db.type}
        />
        <DetailFrame
          locked={Boolean(db.migrationRunId)}
          mobile={{
            root: `/storage/databases/${db.id}`,
            name: db.name,
            parent: { href: "/storage", label: tn("storage") },
            capabilities,
          }}
          header={
            <DatabaseHeader
              db={{
                id: db.id,
                name: db.name,
                type: db.type,
                logo,
                version: db.version,
                status: db.status,
              }}
              canConfigure={canConfigure}
              canDelete={canDelete}
            />
          }
        >
          {props.children}
        </DetailFrame>
      </DatabaseRuntimeShare>
    </DatabaseLiveStatusProvider>
  );
}
