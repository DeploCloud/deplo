import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

export function ServerRoleHint({
  isDeploHost,
  className,
}: {
  isDeploHost?: boolean;
  className?: string;
}) {
  const t = useTranslations("shared.serverRole");
  return (
    <span data-hint className={cn("text-xs text-muted-foreground", className)}>
      {isDeploHost ? t("host") : t("remote")}
    </span>
  );
}
