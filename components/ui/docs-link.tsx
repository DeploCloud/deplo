import { useLocale, useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import { docsUrl, type DocsTopic } from "@/lib/docs";

export function DocsLink({
  topic,
  label,
  className,
}: {
  topic: DocsTopic;
  label?: string;
  className?: string;
}) {
  const t = useTranslations("common");
  const locale = useLocale();
  return (
    <a
      href={docsUrl(topic, locale)}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "font-medium text-foreground underline underline-offset-2 hover:no-underline",
        className,
      )}
    >
      {label ?? t("learnMore")}
    </a>
  );
}
