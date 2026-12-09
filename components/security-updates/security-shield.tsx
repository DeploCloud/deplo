import { ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { SimpleTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

// The card's hint that something it runs has a security fix waiting.
export function SecurityShield({
  count,
  exploited,
}: {
  count: number;
  exploited: number;
}) {
  const t = useTranslations("securityUpdates");
  if (count === 0) return null;
  const text = exploited
    ? t("shieldExploited", { count, exploited })
    : t("shield", { count });
  return (
    <SimpleTooltip content={text}>
      <span className="inline-flex items-center" aria-label={text} role="img">
        <ShieldAlert
          className={cn(
            "size-3.5",
            exploited ? "text-destructive" : "text-warning",
          )}
        />
      </span>
    </SimpleTooltip>
  );
}
