"use client";

import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import type { Placement, PlanService } from "../types";

export interface PortConflict {
  takenPort: number;
  serverName: string;
  invalid: boolean;
}

export function PortConflictRow({
  service,
  conflict,
  port,
  onPlace,
}: {
  service: PlanService;
  conflict: PortConflict;
  port: number | null;
  onPlace: (patch: Partial<Placement>) => void;
}) {
  const t = useTranslations("migrations.tree");
  const exposed = port != null;
  const portField = `imp-port-${service.sourceId}`;
  const toggleField = `imp-expose-${service.sourceId}`;
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-warning-wash-strong py-2 pr-3 text-xs text-warning"
      style={{ paddingLeft: `${0.75 + 3 * 1.25}rem` }}
    >
      <span className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0">
          {t("portTaken", {
            port: String(conflict.takenPort),
            server: conflict.serverName,
          })}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:ml-auto">
        <span className="flex items-center gap-2">
          <Checkbox
            id={toggleField}
            checked={exposed}
            onCheckedChange={(v) =>
              onPlace({
                exposedPort:
                  v === true
                    ? (service.exposedPort ?? conflict.takenPort)
                    : null,
              })
            }
          />
          <label
            htmlFor={toggleField}
            className="cursor-pointer text-foreground"
          >
            {t("expose")}
          </label>
        </span>
        {exposed && (
          <span className="flex items-center gap-2">
            <FieldLabel
              htmlFor={portField}
              className="text-xs"
              info={t("hostPortInfo")}
              docs="databases.hostPort"
            >
              {t("hostPort")}
            </FieldLabel>
            <Input
              id={portField}
              type="number"
              inputMode="numeric"
              min={1024}
              max={65535}
              value={port ?? ""}
              aria-invalid={conflict.invalid || undefined}
              onChange={(e) => {
                const n = Number(e.target.value);
                const next = Number.isInteger(n) && n > 0 ? n : null;
                onPlace({ exposedPort: next });
              }}
              className="h-8 w-24"
            />
          </span>
        )}
      </span>
    </div>
  );
}
