import { test } from "node:test";
import assert from "node:assert/strict";

import type { SourceApplication, SourceCompose } from "../../migration/model";
import { mapAppEnv } from "./app-env";
import type { SharedIndex } from "./shared-vars-import";

test("a variable kept as the app's own copy stays the secret the panel marked", () => {
  const shared: SharedIndex = new Map([
    ["project.API_KEY", { varId: "shv_1", value: "s3cr3t" }],
    ["project.REGION", { varId: "shv_2", value: "eu" }],
  ]);
  const detail = {
    env: "API_KEY=${{project.API_KEY}}\nREGION=${{project.REGION}}\n",
    sharedRefs: [
      { key: "API_KEY", level: "project", sharedKey: "API_KEY", whole: true },
      { key: "REGION", level: "project", sharedKey: "REGION", whole: true },
    ],
    secretEnvKeys: ["API_KEY"],
  } as unknown as SourceApplication & SourceCompose;

  const { dropped } = mapAppEnv(detail, { shared, dbHosts: new Map() }, []);

  assert.equal(dropped.get("API_KEY")?.secret, true);
  assert.equal(dropped.get("REGION")?.secret, false);
});

test("the copy kept when a link is refused holds the shared value, not the template", () => {
  const shared: SharedIndex = new Map([
    ["project.REGION", { varId: "shv_2", value: "eu" }],
  ]);
  const detail = {
    env: "REGION=${{project.REGION}}\n",
    sharedRefs: [
      { key: "REGION", level: "project", sharedKey: "REGION", whole: true },
    ],
  } as unknown as SourceApplication & SourceCompose;

  const { dropped } = mapAppEnv(detail, { shared, dbHosts: new Map() }, []);

  assert.equal(dropped.get("REGION")?.value, "eu");
});
