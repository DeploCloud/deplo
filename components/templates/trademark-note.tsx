import { useTranslations } from "next-intl";
import { InfoTip } from "@/components/ui/info-tip";

/** The trademark disclaimer, folded behind its title so it never takes the page. */
export function TrademarkNote() {
  const t = useTranslations("templates.trademarks");
  return (
    <p className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
      {t("title")}
      <InfoTip content={t("body")} label={t("title")} />
    </p>
  );
}
