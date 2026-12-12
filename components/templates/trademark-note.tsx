import { useTranslations } from "next-intl";

export function TrademarkNote() {
  const t = useTranslations("templates.trademarks");
  return (
    <div className="border-t border-border pt-6 text-center">
      <p className="text-xs font-medium">{t("title")}</p>
      <p className="mx-auto mt-1 max-w-xl text-xs text-muted-foreground">
        {t("body")}
      </p>
    </div>
  );
}
