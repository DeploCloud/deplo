import { test } from "node:test";
import assert from "node:assert/strict";

import { AppCapabilitiesProvider } from "@/components/apps/app-capabilities";
import { renderServerView } from "@/components/servers/server-test-helpers";
import type { Capability } from "@/lib/types/identity";
import { BuildLogStream } from "./build-log-stream";

const stop = (capabilities: Capability[]) =>
  renderServerView(
    <AppCapabilitiesProvider capabilities={capabilities}>
      <BuildLogStream
        deploymentId="dep_1"
        initialLogs={[]}
        initialStatus="building"
      />
    </AppCapabilitiesProvider>,
  ).match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Stop build/)![0];

test("a build is stopped only by who may deploy the App", () => {
  assert.match(stop(["view"]), / disabled=""/);
  assert.doesNotMatch(stop(["view", "deploy_apps"]), / disabled=""/);
});
