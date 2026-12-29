import { useTranslations } from "next-intl";

import { ComposePortsNeedAddress } from "@/components/apps/settings/deployment-settings-form/deploy-source-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import Link from "@/components/ui/link";

/** Where the deploy settings of any other App are: this one follows the App Store. */
export function StoreManagedCard({
  slug,
  needsDedicatedIp = null,
}: {
  slug: string;
  needsDedicatedIp?: { upgradeUrl: string | null } | null;
}) {
  const t = useTranslations("appSettings.updates");
  return (
    <Card>
      <CardContent className="space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-56 flex-1 text-sm">{t("keeps")}</p>
          <Button asChild variant="outline" size="sm">
            <Link href={`/apps/${slug}/settings/updates`}>{t("open")}</Link>
          </Button>
        </div>
        {needsDedicatedIp && (
          <ComposePortsNeedAddress needsDedicatedIp={needsDedicatedIp} />
        )}
      </CardContent>
    </Card>
  );
}
