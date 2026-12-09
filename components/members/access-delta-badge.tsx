import { ShieldMinus, ShieldPlus } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { SimpleTooltip } from "@/components/ui/tooltip";

export function AccessDeltaBadge({
  delta,
  roleName,
  className,
}: {
  delta: "less" | "more" | null;
  roleName: string | null;
  className?: string;
}) {
  const t = useTranslations("members.delta");
  if (!delta) return null;
  const less = delta === "less";
  const Icon = less ? ShieldMinus : ShieldPlus;
  const role = roleName ?? t("theirRole");
  return (
    <SimpleTooltip
      content={less ? t("lessTip", { role }) : t("moreTip", { role })}
    >
      <Badge variant={less ? "warning" : "info"} className={className}>
        <Icon className="size-3" aria-hidden />
        {less ? t("less") : t("more")}
      </Badge>
    </SimpleTooltip>
  );
}
