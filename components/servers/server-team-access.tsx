"use client";

import * as React from "react";
import { Check, Globe, Users } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { FieldLabel } from "@/components/ui/info-tip";
import { veilProps } from "@/components/templates/veil";
import { cn } from "@/lib/utils";

export interface TeamOption {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export interface ServerAccess {
  allTeams: boolean;
  teamIds: string[];
}

export function accessIsComplete(a: ServerAccess) {
  return a.allTeams || a.teamIds.length > 0;
}

export function ServerTeamAccess({
  value,
  teams,
  onChange,
  disabled,
  label = "Team access",
  info = "Which teams are allowed to deploy to this server.",
  docs = "servers.teams",
  allDescription = "Every team can deploy here",
}: {
  label?: React.ReactNode;
  allDescription?: string;
  info?: string;
  docs?: React.ComponentProps<typeof FieldLabel>["docs"];
  value: ServerAccess;
  teams: TeamOption[];
  onChange: (next: ServerAccess) => void;
  disabled?: boolean;
}) {
  const count = value.teamIds.length;

  return (
    <div className="space-y-2">
      {label && (
        <FieldLabel info={info} docs={docs}>
          {label}
        </FieldLabel>
      )}
      <div className="grid grid-cols-2 gap-2">
        <AccessOption
          icon={Globe}
          title="All teams"
          description={allDescription}
          selected={value.allTeams}
          disabled={disabled}
          onSelect={() => onChange({ allTeams: true, teamIds: [] })}
        />
        <AccessOption
          icon={Users}
          title="Specific teams"
          description="Only the teams you pick"
          selected={!value.allTeams}
          disabled={disabled}
          onSelect={() => onChange({ allTeams: false, teamIds: value.teamIds })}
        />
      </div>

      {!value.allTeams && (
        <TeamChecklist
          teams={teams}
          value={value.teamIds}
          onChange={(teamIds) => onChange({ allTeams: false, teamIds })}
          disabled={disabled}
          className="mt-2 rounded-xl border border-border p-2"
        />
      )}
      {!value.allTeams && count > 0 && (
        <p className="text-xs text-muted-foreground">
          {`${count} team${count === 1 ? "" : "s"} selected.`}
        </p>
      )}
    </div>
  );
}

export function TeamChecklist({
  teams,
  value,
  onChange,
  disabled,
  className,
}: {
  teams: TeamOption[];
  value: string[];
  onChange: (teamIds: string[]) => void;
  disabled?: boolean;
  className?: string;
}) {
  const selected = new Set(value);

  function toggleTeam(id: string, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    onChange([...next]);
  }

  return (
    <div className={cn("max-h-48 space-y-1 overflow-y-auto", className)}>
      {teams.length === 0 ? (
        <p className="px-1 py-2 text-xs text-muted-foreground">
          No teams to choose from.
        </p>
      ) : (
        teams.map((team) => (
          <label
            key={team.id}
            className="flex cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 hover:bg-accent"
          >
            <Checkbox
              checked={selected.has(team.id)}
              onCheckedChange={(c) => toggleTeam(team.id, c === true)}
              disabled={disabled}
            />
            <TeamAvatar name={team.name} avatarUrl={team.avatarUrl} />
            <span className="truncate text-sm">{team.name}</span>
          </label>
        ))
      )}
    </div>
  );
}

export function AccessOption({
  icon: Icon,
  title,
  description,
  selected,
  disabled,
  onSelect,
  badge,
  accent,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  badge?: React.ReactNode;
  accent?: { hue: number; iconClassName: string };
}) {
  const veil = accent
    ? veilProps({ hue: accent.hue }, selected ? "on" : "hover")
    : {};
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      style={veil.style}
      className={cn(
        "flex flex-col gap-1 rounded-xl border p-3 text-left transition-colors",
        selected
          ? accent
            ? "border-primary ring-1 ring-primary/60"
            : "border-primary bg-accent"
          : "border-border hover:bg-surface-strong",
        disabled && "cursor-not-allowed opacity-50",
        veil.className,
      )}
    >
      <span className="flex items-center gap-1.5 text-sm font-medium">
        <Icon className={cn("size-4", accent?.iconClassName)} />
        {title}
        {badge}
        {selected && <Check className="ml-auto size-4 text-primary" />}
      </span>
      <span className="text-xs text-muted-foreground">{description}</span>
    </button>
  );
}
