"use client";

import { useEffect } from "react";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { recoverableError, reloadWhenBack } from "@/lib/stale-build";
import { Spinner } from "@/components/ui/spinner";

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

  if (recoverable)
    return (
      <div className="flex flex-col items-center justify-center gap-5 rounded-xl border border-dashed border-border py-20 text-center">
        <div className="flex size-12 items-center justify-center rounded-full border border-border bg-secondary">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">
            {recoverable === "stale" ? t("staleTitle") : t("interruptedTitle")}
          </h2>
          <p className="max-w-sm text-sm text-muted-foreground">
            {recoverable === "stale" ? t("staleBody") : t("interruptedBody")}
          </p>
        </div>
        <Button onClick={() => window.location.reload()}>{tc("reload")}</Button>
      </div>
    );

  return (
    <div className="flex flex-col items-center justify-center gap-5 rounded-xl border border-dashed border-border py-20 text-center">
      <div className="flex size-12 items-center justify-center rounded-full border border-border bg-secondary">
        <TriangleAlert className="size-5 text-[var(--warning)]" />
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="max-w-sm text-sm text-muted-foreground">{t("body")}</p>
      </div>
      <Button onClick={() => retry()}>{tc("tryAgain")}</Button>
    </div>
  );
}
