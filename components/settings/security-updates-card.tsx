"use client";

import { ShieldAlert } from "lucide-react";

import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import type { SecurityUpdatesStatus } from "@/lib/data/security-updates/settings";
import { timeAgo } from "@/lib/utils";

function statusLine(s: SecurityUpdatesStatus): string {
  if (s.failingSince)
    return `Couldn't reach OSV.dev since ${new Date(s.failingSince).toLocaleString()}.`;
  return s.lastCheckedAt
    ? `Checks every app and database. Last checked ${timeAgo(s.lastCheckedAt)}.`
    : "Checks every app and database. Not checked yet.";
}

// Always on: it has no switch.
export function SecurityUpdatesCard({
  status,
}: {
  status: SecurityUpdatesStatus;
}) {
  return (
    <SettingItem
      icon={ShieldAlert}
      title="Security updates"
      info="Deplo sends OSV.dev the name and version of each package your apps use, nothing that names your apps or this Deplo."
      docs="security.updatesPrivacy"
      description={statusLine(status)}
    />
  );
}
