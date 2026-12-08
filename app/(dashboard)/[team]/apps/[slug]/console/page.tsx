import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import Link from "@/components/ui/link";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { hasAppCapability } from "@/lib/data/node-access";
import { getConsoleInfo } from "@/lib/data/console";
import { LiveConsole } from "@/components/apps/live-console";
import { EmptyState } from "@/components/shared/empty-state";
import { ConsoleOffArt } from "@/components/art/data";
import { Button } from "@/components/ui/button";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("console") };
}

export default async function AppConsolePage(
  props: PageProps<"/[team]/apps/[slug]/console">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();
  if (!project.consoleEnabled) {
    const canTurnOn = await hasAppCapability(project.id, "configure_apps");
    const t = await getTranslations("app.pages.console");
    return (
      <EmptyState
        graphic={<ConsoleOffArt />}
        title={t("offTitle")}
        description={t("offDescription")}
        docs="console.overview"
        action={
          canTurnOn && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/apps/${project.slug}/settings/advanced#console`}>
                {t("openAdvanced")}
              </Link>
            </Button>
          )
        }
      />
    );
  }
  if (!(await hasAppCapability(project.id, "open_app_console"))) notFound();

  const info = await getConsoleInfo(project.id);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <LiveConsole
        appId={project.id}
        title={{
          label: project.name,
          href: `/apps/${project.slug}`,
          settingsHref: `/apps/${project.slug}/settings/advanced`,
        }}
        initialInfo={
          info?.running
            ? {
                containerName: info.containerName,
                instances: info.instances,
              }
            : null
        }
        initialRunning={!!info?.running}
      />
    </div>
  );
}
