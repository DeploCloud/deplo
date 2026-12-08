import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { PreviewsNeedRepoArt, PreviewsOffArt } from "@/components/art/apps";

export function PreviewsNeedGithub({ slug }: { slug: string }) {
  const t = useTranslations("deployments.previews.needGithub");
  return (
    <EmptyState
      graphic={<PreviewsNeedRepoArt />}
      title={t("title")}
      docs="previews.overview"
      description={t("description")}
      action={
        <Button asChild variant="outline" size="sm">
          <Link href={`/apps/${slug}/settings/pull-requests`}>
            {t("action")}
          </Link>
        </Button>
      }
    />
  );
}

export function PreviewsOff({ slug }: { slug: string }) {
  const t = useTranslations("deployments.previews.off");
  return (
    <EmptyState
      graphic={<PreviewsOffArt />}
      title={t("title")}
      docs="previews.turnOn"
      description={t("description")}
      action={
        <Button asChild variant="outline" size="sm">
          <Link href={`/apps/${slug}/settings/pull-requests`}>
            {t("action")}
          </Link>
        </Button>
      }
    />
  );
}
