"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { SquareTerminal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { CapabilityTip } from "@/components/apps/app-capabilities";
import { gqlAction } from "@/lib/graphql-client";
import { DocsLink } from "@/components/ui/docs-link";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";

const SET_ENABLED = /* GraphQL */ `
  mutation ($appId: ID!, $enabled: Boolean!) {
    updateAppSettings(id: $appId, input: { consoleEnabled: $enabled }) {
      id
    }
  }
`;

export function ConsoleSettingsForm({
  appId,
  slug,
  enabled: initial,
  canConsole,
}: {
  appId: string;
  slug: string;
  enabled: boolean;
  canConsole: boolean;
}) {
  const gate = useConfirmGate();
  const draft = useSavedDraft(initial, {
    anchor: "console",
    save: async (value) => {
      if (value && !(await gate.ask())) return null;
      return gqlAction(SET_ENABLED, { appId, enabled: value });
    },
  });
  return (
    <FeatureRow
      id="console"
      changed={draft.dirty}
      icon={SquareTerminal}
      title="Console"
      description="Open a terminal inside the running container, as its own user and with no sandbox. No SSH needed."
      control={
        <>
          {draft.saved &&
            (canConsole ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`/apps/${slug}/console`}>Open console</Link>
              </Button>
            ) : (
              <CapabilityTip cap="open_app_console">
                <Button size="sm" variant="outline" disabled>
                  Open console
                </Button>
              </CapabilityTip>
            ))}
          <Switch
            checked={draft.value}
            onCheckedChange={draft.set}
            aria-label="Console"
          />
        </>
      }
    >
      <ConfirmAction
        {...gate.confirmProps}
        title="Turn on the console?"
        description={
          <>
            Anyone holding the console Capability gets a{" "}
            <strong>shell inside this app&apos;s container</strong>, with the
            container&apos;s own privileges.{" "}
            <DocsLink topic="console.overview" />
          </>
        }
        confirmLabel="Turn it on"
        variant="default"
      />
    </FeatureRow>
  );
}
