"use client";

import { Code, GitBranch } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  SettingGroup,
  SettingItem,
} from "@/components/settings/deplo-settings-panel/setting-item";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import type { DeveloperMode } from "@/lib/data/developer-mode/settings";

// Only while it is on: once saved off it hides again, until the About version is clicked 10 times.
export function DeveloperModeGroup({ initial }: { initial: DeveloperMode }) {
  const enabled = useSavedDraft(true, {
    anchor: "developer-mode-row",
    save: (on) =>
      gqlAction(
        /* GraphQL */ `
          mutation SetDeveloperMode($enabled: Boolean!) {
            setDeveloperMode(enabled: $enabled) {
              enabled
            }
          }
        `,
        { enabled: on },
      ),
  });
  const branch = useSavedDraft(initial.branch, {
    anchor: "developer-mode-branch-row",
    problem: (v) => (v.trim() ? null : "Name a branch."),
    save: (v) =>
      gqlAction(
        /* GraphQL */ `
          mutation SetDeveloperModeBranch($branch: String!) {
            setDeveloperModeBranch(branch: $branch) {
              branch
            }
          }
        `,
        { branch: v.trim() },
      ),
  });

  return (
    <SettingGroup icon={Code} title="Developer mode">
      <SettingItem
        id="developer-mode-row"
        changed={enabled.dirty}
        icon={Code}
        title="Developer mode"
        htmlFor="developer-mode"
        info="This server builds each commit itself, with up to 5 GB of memory. Automatic updates never install one."
        description="Updates also offers the newest commits that pass lint."
        control={
          <Switch
            id="developer-mode"
            checked={enabled.value}
            onCheckedChange={enabled.set}
          />
        }
      />
      <SettingItem
        id="developer-mode-branch-row"
        changed={branch.dirty}
        icon={GitBranch}
        title="Branch"
        htmlFor="developer-mode-branch"
        description="The branch of Deplo's repository its commits come from."
        control={
          <Input
            id="developer-mode-branch"
            value={branch.value}
            onChange={(e) => branch.set(e.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            className="w-48 font-mono"
          />
        }
      />
    </SettingGroup>
  );
}
