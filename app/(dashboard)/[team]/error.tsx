"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";

import { PageErrorGraphic, PageUpdatingGraphic } from "@/components/art/scenes";
import { FillScreen } from "@/components/shared/fill-screen";
import { ScreenMessage } from "@/components/shared/screen-message";
import { Button } from "@/components/ui/button";
import { recoverableError, reloadWhenBack } from "@/lib/ui/stale-build";

export default function DashboardError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const t = useTranslations("common.pageError");
  const tc = useTranslations("common");
  const recoverable = recoverableError(error);

  useEffect(() => {
    if (recoverable) return reloadWhenBack();
    console.error(error);
  }, [error, recoverable]);

  const [Art, title, body] =
    recoverable === "stale"
      ? [PageUpdatingGraphic, t("staleTitle"), t("staleBody")]
      : recoverable
        ? [PageUpdatingGraphic, t("interruptedTitle"), t("interruptedBody")]
        : [PageErrorGraphic, t("title"), t("body")];

  return (
    <FillScreen className="flex flex-col items-center justify-center py-6">
      <ScreenMessage
        graphic={<Art className="h-auto w-56" />}
        title={title}
        description={body}
      >
        {recoverable ? (
          <Button onClick={() => window.location.reload()}>
            {tc("reload")}
          </Button>
        ) : (
          <Button onClick={() => retry()}>{tc("tryAgain")}</Button>
        )}
      </ScreenMessage>
    </FillScreen>
  );
}
