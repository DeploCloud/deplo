"use client";

import * as React from "react";
import { ShieldAlert } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { gqlAction } from "@/lib/graphql-client";
import type { SecurityUpdatesStatus } from "@/lib/data/security-updates/settings";
import { timeAgo } from "@/lib/utils";

function statusLine(s: SecurityUpdatesStatus): string {
  if (!s.enabled)
    return "Off: nothing is checked and nothing leaves this Deplo.";
  if (s.failingSince)
    return `Couldn't reach OSV.dev since ${new Date(s.failingSince).toLocaleString()}.`;
  return s.lastCheckedAt
    ? `Checks every app and database. Last checked ${timeAgo(s.lastCheckedAt)}.`
    : "Checks every app and database. Not checked yet.";
}

export function SecurityUpdatesCard({
  status,
}: {
  status: SecurityUpdatesStatus;
}) {
  const confirmOff = useConfirmGate();
  // Off is the risky way: it asks first.
  const draft = useSavedDraft(status.enabled, {
    anchor: "security-updates-row",
    save: async (next) => {
      if (!next && !(await confirmOff.ask())) return null;
      return gqlAction(
        `mutation($enabled: Boolean!) {
         setSecurityUpdatesEnabled(enabled: $enabled) { enabled }
       }`,
        { enabled: next },
      );
    },
  });
  const on = draft.value;

  return (
    <SettingItem
      id="security-updates-row"
      changed={draft.dirty}
      icon={ShieldAlert}
      title="Security updates"
      htmlFor="security-updates-enabled"
      info="Deplo sends OSV.dev the name and version of each package your apps use, nothing that names your apps or this Deplo."
      docs="security.updatesPrivacy"
      description={statusLine({ ...status, enabled: on })}
      control={
        <Switch
          id="security-updates-enabled"
          checked={on}
          onCheckedChange={draft.set}
        />
      }
    >
      <ConfirmAction
        {...confirmOff.confirmProps}
        title="Turn off security updates?"
        description="Deplo stops checking your apps and databases for known vulnerabilities."
        consequence="A package with a known flaw keeps running, and nobody is told about it. Nothing is sent to OSV.dev."
        confirmLabel="Turn off"
      />
    </SettingItem>
  );
}
