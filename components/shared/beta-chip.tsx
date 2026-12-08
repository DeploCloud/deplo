import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export function BetaChip({ className }: { className?: string }) {
  const t = useTranslations("shared");
  return (
    <Badge
      variant="info"
      className={cn("text-[10px] font-normal uppercase", className)}
    >
      {t("beta")}
    </Badge>
  );
}
