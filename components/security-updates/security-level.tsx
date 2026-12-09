import { ShieldAlert, ShieldX, Shield } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type { Level } from "@/lib/security-updates/fix-kind";

export const LEVEL_META: Record<
  Level,
  {
    icon: typeof Shield;
    variant: "destructive" | "warning" | "muted";
  }
> = {
  exploited: { icon: ShieldX, variant: "destructive" },
  critical: { icon: ShieldAlert, variant: "warning" },
  high: { icon: Shield, variant: "muted" },
};

export function SecurityLevelBadge({ level }: { level: Level }) {
  const t = useTranslations("securityUpdates.level");
  const m = LEVEL_META[level];
  return (
    <Badge variant={m.variant} className="shrink-0">
      <m.icon className="size-3" />
      {t(level)}
    </Badge>
  );
}
