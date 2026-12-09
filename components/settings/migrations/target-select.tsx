"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TeamAvatar } from "@/components/shared/user-avatar";
import type { TeamTarget } from "./queue";
import type { TargetTeam } from "./types";

const NEW_TEAM = "new";

export function TargetSelect({
  value,
  teams,
  sourceName,
  disabled,
  onChange,
}: {
  value: TeamTarget;
  teams: TargetTeam[];
  sourceName: string;
  disabled: boolean;
  onChange: (target: TeamTarget) => void;
}) {
  const t = useTranslations("migrations.target");
  return (
    <Select
      value={value.kind === "new" ? NEW_TEAM : value.teamId}
      onValueChange={(v) =>
        onChange(
          v === NEW_TEAM ? { kind: "new" } : { kind: "existing", teamId: v },
        )
      }
      disabled={disabled}
    >
      <SelectTrigger
        className="w-[10rem]"
        aria-label={t("label", { name: sourceName })}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {teams.length > 0 && (
          <SelectGroup>
            <SelectLabel>{t("existing")}</SelectLabel>
            {teams.map((team) => (
              <SelectItem key={team.id} value={team.id}>
                <span className="flex items-center gap-2">
                  <TeamAvatar
                    name={team.name}
                    avatarUrl={team.avatarUrl}
                    size="xs"
                  />
                  <span className="truncate">{team.name}</span>
                </span>
              </SelectItem>
            ))}
          </SelectGroup>
        )}
        <SelectItem value={NEW_TEAM}>
          <span className="flex items-center gap-2">
            <Plus className="size-4 text-muted-foreground" />
            <span className="truncate">{t("new")}</span>
          </span>
        </SelectItem>
      </SelectContent>
    </Select>
  );
}
