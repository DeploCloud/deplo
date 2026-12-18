"use client";

import * as React from "react";
import { Check, ChevronDown, Globe, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandItem,
  CommandList,
  CommandSearch,
} from "@/components/ui/command";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SlidingButtonGroup } from "@/components/ui/sliding-button-group";
import { TeamAvatar, TeamAvatarStack } from "@/components/shared/user-avatar";
import { AnimatedWidth } from "@/components/shared/animated-height";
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
  label,
  info,
  docs = "servers.teams",
  allDescription,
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
  const t = useTranslations("servers.teamAccess");
  const count = value.teamIds.length;
  const shownLabel = label === undefined ? t("label") : label;

  return (
    <div className="space-y-2">
      {shownLabel && (
        <FieldLabel info={info ?? t("info")} docs={docs}>
          {shownLabel}
        </FieldLabel>
      )}
      <div className="grid grid-cols-2 gap-2">
        <AccessOption
          icon={Globe}
          title={t("allTeams")}
          description={allDescription ?? t("allDescription")}
          selected={value.allTeams}
          disabled={disabled}
          onSelect={() => onChange({ allTeams: true, teamIds: [] })}
        />
        <AccessOption
          icon={Users}
          title={t("specificTeams")}
          description={t("specificDescription")}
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
          {t("selected", { count })}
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
  const t = useTranslations("servers.teamAccess");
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
          {t("noTeams")}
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

export function toggleTeamId(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

export const matchesTeamName = (
  _value: string,
  search: string,
  keywords?: string[],
) =>
  keywords?.some((k) => k.toLowerCase().includes(search.trim().toLowerCase()))
    ? 1
    : 0;

export function TeamAccessPicker({
  value,
  teams,
  onChange,
  disabled,
  label,
}: {
  value: ServerAccess;
  teams: TeamOption[];
  onChange: (next: ServerAccess) => void;
  disabled?: boolean;
  label: string;
}) {
  const t = useTranslations("servers.teamAccess");
  const [open, setOpen] = React.useState(false);
  const selected = new Set(value.teamIds);
  const picked = value.teamIds.flatMap(
    (id) => teams.find((team) => team.id === id) ?? [],
  );
  const segment = (on: boolean) =>
    cn(
      "flex h-8 items-center rounded-md px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50",
      on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
    );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor>
        <SlidingButtonGroup aria-label={label}>
          <button
            type="button"
            aria-pressed={value.allTeams}
            disabled={disabled}
            onClick={() => onChange({ allTeams: true, teamIds: value.teamIds })}
            className={segment(value.allTeams)}
          >
            {t("allTeams")}
          </button>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-pressed={!value.allTeams}
              disabled={disabled}
              onClick={() => {
                if (value.allTeams)
                  onChange({ allTeams: false, teamIds: value.teamIds });
              }}
              className={segment(!value.allTeams)}
            >
              {t("specificTeams")}
              <AnimatedWidth>
                {!value.allTeams && picked.length > 0 && (
                  <span className="ps-2">
                    <TeamAvatarStack
                      teams={picked}
                      max={2}
                      className="border-secondary"
                    />
                  </span>
                )}
              </AnimatedWidth>
              <ChevronDown className="ms-2 size-3.5 text-muted-foreground" />
            </button>
          </PopoverTrigger>
        </SlidingButtonGroup>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        className="w-(--radix-popover-trigger-width) p-0"
      >
        <Command filter={matchesTeamName}>
          <CommandSearch placeholder={t("search")} />
          <CommandList className="max-h-64 p-1">
            <CommandEmpty>
              {teams.length ? t("noMatch") : t("noTeams")}
            </CommandEmpty>
            {teams.map((team) => {
              const on = selected.has(team.id);
              return (
                <CommandItem
                  key={team.id}
                  value={team.id}
                  keywords={[team.name]}
                  aria-checked={on}
                  onSelect={() =>
                    onChange({
                      allTeams: false,
                      teamIds: toggleTeamId(value.teamIds, team.id),
                    })
                  }
                  className="h-auto gap-2.5 px-2 py-2"
                >
                  <Checkbox
                    checked={on}
                    tabIndex={-1}
                    aria-hidden
                    className="pointer-events-none"
                  />
                  <TeamAvatar name={team.name} avatarUrl={team.avatarUrl} />
                  <span className="truncate">{team.name}</span>
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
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
