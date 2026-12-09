"use client";

import { Archive, Hammer, ServerCog } from "lucide-react";
import { useTranslations } from "next-intl";

import { AccessOption } from "@/components/servers/server-team-access";

export type ServerRole = "everything" | "build" | "storage";

// Copy in servers.roles.<id>.
export const SERVER_ROLES: {
  id: ServerRole;
  icon: React.ElementType;
  hue: number;
  iconClassName: string;
}[] = [
  {
    id: "everything",
    icon: ServerCog,
    hue: 258,
    iconClassName: "text-info",
  },
  {
    id: "build",
    icon: Hammer,
    hue: 73,
    iconClassName: "text-warning",
  },
  {
    id: "storage",
    icon: Archive,
    hue: 293,
    iconClassName: "text-violet",
  },
];

export function ServerRoleOptions({
  value,
  onChange,
  disabled,
}: {
  value: ServerRole;
  onChange: (role: ServerRole) => void;
  disabled?: (role: ServerRole) => boolean;
}) {
  const t = useTranslations("servers.roles");
  return (
    <div role="radiogroup" className="grid gap-2 sm:grid-cols-3">
      {SERVER_ROLES.map((role) => (
        <AccessOption
          key={role.id}
          icon={role.icon}
          title={t(`${role.id}.title`)}
          description={t(`${role.id}.description`)}
          accent={{ hue: role.hue, iconClassName: role.iconClassName }}
          selected={value === role.id}
          disabled={disabled?.(role.id)}
          onSelect={() => onChange(role.id)}
        />
      ))}
    </div>
  );
}
