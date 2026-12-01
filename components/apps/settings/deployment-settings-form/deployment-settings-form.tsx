"use client";

import * as React from "react";
import { BuildOutputCard } from "@/components/apps/settings/build-output-card";
import { ReleasesCard } from "./releases-card";
import { DeploySourceCard } from "./deploy-source-card";
import {
  useDeploymentSettings,
  type DeploymentSettingsProps,
} from "./use-deployment-settings";

export function DeploymentSettingsForm(props: DeploymentSettingsProps) {
  const [generation, setGeneration] = React.useState(0);
  return (
    <DeploymentSettingsCards
      key={generation}
      {...props}
      onDiscard={() => setGeneration((g) => g + 1)}
    />
  );
}

function DeploymentSettingsCards({
  onDiscard,
  ...props
}: DeploymentSettingsProps & { onDiscard: () => void }) {
  const settings = useDeploymentSettings(props, onDiscard);

  return (
    <div className="space-y-6">
      <DeploySourceCard {...props} settings={settings} />

      {settings.buildCardVisible && (
        <BuildOutputCard
          build={settings.build}
          onBuildChange={settings.setBuild}
          lastBuiltWith={props.lastBuiltWith}
          framework={settings.frameworkOverride ?? props.framework}
          detectedFramework={props.framework}
          onFrameworkChange={settings.setFrameworkOverride}
          dirty={settings.buildDirty}
        />
      )}

      {(settings.autoDeployPossible || props.rollbackKeep != null) && (
        <ReleasesCard
          settings={settings}
          appId={props.appId}
          rollbackKeep={props.rollbackKeep}
        />
      )}
    </div>
  );
}
