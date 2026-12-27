"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** A list that could not be read: the reason and a retry, never the empty state. */
export function LoadFailed({
  error,
  onRetry,
}: {
  error: string;
  onRetry: () => void;
}) {
  const t = useTranslations("common");
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 py-10 text-center text-sm text-muted-foreground"
    >
      <p className="max-w-md text-balance">{error}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t("tryAgain")}
      </Button>
    </div>
  );
}
