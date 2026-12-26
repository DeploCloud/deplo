import { test } from "node:test";
import assert from "node:assert/strict";

import { AppCapabilitiesProvider } from "@/components/apps/app-capabilities";
import { renderServerView } from "@/components/servers/server-test-helpers";
import type { Capability } from "@/lib/types/identity";
import { DeploymentSettingsForm } from "./deployment-settings-form";
import type { DeploymentSettingsProps } from "./use-deployment-settings";

const props: DeploymentSettingsProps = {
  appId: "app_1",
  slug: "web",
  build: {
    buildMethod: "railpack",
    methodAuto: true,
    methodSettings: {},
    rootDirectory: "./",
    includeFilesOutsideRoot: false,
    skipUnchangedDeployments: false,
    buildCache: true,
    buildCacheClearPending: false,
    installCommand: null,
    buildCommand: null,
    outputDirectory: null,
    startCommand: null,
    runtimeVersion: "",
    port: 3000,
  },
  framework: null,
  frameworkOverride: null,
  autoDeploy: false,
  source: "upload",
  repo: null,
  dockerImage: null,
  upload: null,
  compose: null,
  installations: [],
  connections: [],
  providers: [],
  isInstanceAdmin: false,
  webhook: null,
  repoAccess: null,
  cloneRefusal: null,
  connectionAccess: [],
  canManageGit: false,
  rollbackKeep: null,
};

const render = (capabilities: Capability[]) =>
  renderServerView(
    <AppCapabilitiesProvider capabilities={capabilities}>
      <DeploymentSettingsForm {...props} />
    </AppCapabilitiesProvider>,
  );

test("the archive drop zone is closed to a person who may only look", () => {
  assert.match(render(["view"]), /aria-disabled="true"/);
  assert.doesNotMatch(render(["view", "configure_apps"]), /aria-disabled/);
});
