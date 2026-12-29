import { CirclePause } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Strip } from "@/components/deplo-move/frozen-banner";

// DEP-279: every page of a suspended team says so, above everything else. A closing team is not shown at all.
export async function TeamStateBanner({
  suspended,
  payUrl,
}: {
  suspended: boolean;
  payUrl?: string | null;
}) {
  if (!suspended) return null;
  const t = await getTranslations("teams.lifecycle.banner");
  return (
    <Strip
      icon={CirclePause}
      message={t("suspended")}
      progressHref={null}
      action={
        payUrl ? (
          <a
            href={payUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium underline underline-offset-2 hover:no-underline"
          >
            {t("pay")}
          </a>
        ) : undefined
      }
    />
  );
}
