"use client";

import { Cloud, Server } from "lucide-react";
import { useTranslations } from "next-intl";
import { BetaChip } from "@/components/shared/beta-chip";
import { useServerChoice } from "@/components/teams/team-plan";
import { KindCard } from "@/components/shared/kind-card";
import type { DestinationKind } from "@/lib/types/backup";

export function DestinationKindPicker({
  kind,
  onChange,
}: {
  kind: DestinationKind;
  onChange: (kind: DestinationKind) => void;
}) {
  const t = useTranslations("backups.create");
  if (!useServerChoice()) return null;
  return (
    <div
      role="radiogroup"
      aria-label={t("type")}
      className="grid grid-cols-2 gap-3"
    >
      <KindCard
        selected={kind === "server"}
        onSelect={() => onChange("server")}
        icon={<Server className="size-4" />}
        title={t("server")}
        caption={t("serverCaption")}
        badge={<BetaChip />}
      />
      <KindCard
        selected={kind === "s3"}
        onSelect={() => onChange("s3")}
        icon={<Cloud className="size-4" />}
        title={t("s3")}
        caption={t("s3Caption")}
      />
    </div>
  );
}
