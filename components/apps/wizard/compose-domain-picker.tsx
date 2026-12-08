"use client";

import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import type { ComposeRouteCandidate } from "@/lib/deploy/compose-lint/routing";

export function ComposeDomainPicker({
  candidates,
  selected,
  onToggle,
}: {
  candidates: ComposeRouteCandidate[];
  selected: string[];
  onToggle: (service: string, on: boolean) => void;
}) {
  const t = useTranslations("newApp.domains");
  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-sm font-medium">{t("title")}</p>
      <p className="mt-1 text-xs text-muted-foreground">{t("hint")}</p>
      <div className="mt-3 grid gap-2">
        {candidates.map((c) => (
          <div key={c.name} className="flex items-center gap-2">
            <Checkbox
              id={`route-${c.name}`}
              checked={c.isPrimary || selected.includes(c.name)}
              disabled={c.isPrimary || c.isReserved}
              onCheckedChange={(v) => onToggle(c.name, v === true)}
            />
            <label
              htmlFor={`route-${c.name}`}
              className="min-w-0 flex-1 truncate text-sm"
            >
              {c.name}
              <span className="ml-2 text-xs text-muted-foreground">
                {t("port", { port: c.port })}
              </span>
            </label>
            {c.isPrimary && <Badge variant="secondary">{t("primary")}</Badge>}
            {c.isReserved ? (
              <Badge variant="outline">{t("reserved")}</Badge>
            ) : (
              c.isDatastore && <Badge variant="outline">{t("database")}</Badge>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
