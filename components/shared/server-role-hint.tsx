import { useTranslations } from "next-intl";

export function ServerRoleHint({ isDeploHost }: { isDeploHost?: boolean }) {
  const t = useTranslations("shared.serverRole");
  return (
    <span data-hint className="text-xs text-muted-foreground">
      {isDeploHost ? t("host") : t("remote")}
    </span>
  );
}
