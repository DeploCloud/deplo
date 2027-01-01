"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Hammer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import { gqlAction } from "@/lib/graphql-client";
import { CapabilityTip, useAppCan } from "@/components/apps/app-capabilities";
import type { DeploySource } from "@/lib/types/app";
import { Pulse } from "@/components/motion/pulse";

// A key under appSettings.rebuild.tip.
const REBUILD_TIP: Record<DeploySource, "code" | "image" | "compose"> = {
  github: "code",
  git: "code",
  upload: "code",
  "docker-image": "image",
  compose: "compose",
};

export function RebuildContainerRow({
  appId,
  slug,
  source,
}: {
  appId: string;
  slug: string;
  source: DeploySource;
}) {
  const t = useTranslations("appSettings.rebuild");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const can = useAppCan("deploy_apps");

  function rebuild() {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!) { rebuildApp(id: $id) { id latestDeployment { id } } }`,
        { id: appId },
        (d: {
          rebuildApp: { latestDeployment: { id: string } | null } | null;
        }) => d.rebuildApp?.latestDeployment?.id ?? null,
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(t("started"));
      router.push(
        res.data
          ? `/apps/${slug}/deployments/${res.data}`
          : `/apps/${slug}/deployments`,
      );
    });
  }

  return (
    <FeatureRow
      icon={Hammer}
      title={t("title")}
      info={t(`tip.${REBUILD_TIP[source]}`)}
      docs="deploy.trace"
      description={t(
        source === "compose" ? "descriptionCompose" : "description",
      )}
      control={
        <CapabilityTip cap="deploy_apps">
          <Button
            size="sm"
            variant="outline"
            onClick={rebuild}
            disabled={pending || !can}
          >
            <Pulse active={pending}>
              <Hammer className="size-4" />
            </Pulse>
            {pending ? t("starting") : t("title")}
          </Button>
        </CapabilityTip>
      }
    />
  );
}
