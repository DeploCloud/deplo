import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { getLogsInfo } from "@/lib/data/console";
import { hasAppCapability } from "@/lib/data/node-access";
import { EmptyState } from "@/components/shared/empty-state";
import { ExtensionSlots } from "@/components/extensions/extension-slots";
import { SlotButtons } from "@/components/extensions/slot-panel";
import { LiveLogs } from "@/components/apps/live-logs";
import { DEFAULT_LOG_RANGE_DAYS } from "@/lib/types/deployment";
import { AppLogsLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("logs") };
}

export default async function AppLogsPage(
  props: PageProps<"/[team]/apps/[slug]/logs">,
) {
  const { slug } = await props.params;
  const { container } = await props.searchParams;
  const project = await getAppBySlug(slug);
  if (!project) notFound();

  if (!(await hasAppCapability(project.id, "view_logs"))) {
    const t = await getTranslations("app.pages.logs");
    const tp = await getTranslations("permissions.caps");
    return (
      <EmptyState
        graphic={<AppLogsLockedArt />}
        title={t("lockedTitle")}
        docs="roles.floorCeiling"
        description={t("lockedDescription", {
          permission: tp("view_logs.label"),
        })}
      />
    );
  }

  const info = await getLogsInfo(project.id);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ExtensionSlots of={{ "app.logs": [project.id] }}>
        <LiveLogs
          toolbar={
            <SlotButtons
              slot="app.logs"
              align="start"
              id={project.id}
              on={{ appId: project.id, name: project.name }}
            />
          }
          appId={project.id}
          title={{ label: project.name, href: `/apps/${project.slug}` }}
          initialInstances={info?.instances ?? []}
          initialStreamable={!!info?.streamable}
          initialUnreachable={!!info?.unreachable}
          initialSupportsTimeline={!!info?.supportsTimeline}
          initialLogMaxDays={info?.logMaxDays ?? DEFAULT_LOG_RANGE_DAYS}
          deploymentsHref={`/apps/${project.slug}/deployments`}
          initialContainer={
            typeof container === "string" ? container : undefined
          }
        />
      </ExtensionSlots>
    </div>
  );
}
