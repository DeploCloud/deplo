import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReactNode } from "react";

import { AppCapabilitiesProvider } from "@/components/apps/app-capabilities";
import { renderServerView } from "@/components/servers/server-test-helpers";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import type { Capability } from "@/lib/types/identity";
import { DatabaseControls } from "./database-controls";
import { DatabaseDanger } from "./database-danger";
import { DatabaseRedeployButton } from "./database-redeploy-button";

const disabledButtons = (capabilities: Capability[], child: ReactNode) =>
  renderServerView(
    <AppCapabilitiesProvider capabilities={capabilities}>
      {child}
    </AppCapabilitiesProvider>,
  ).match(/<button[^>]* disabled=""/g)?.length ?? 0;

test("stop, restart and redeploy are off without the permission to control databases", () => {
  const header = (
    <>
      <DatabaseControls id="db_1" status="running" />
      <DatabaseRedeployButton id="db_1" />
    </>
  );
  assert.equal(disabledButtons(["view", "configure_databases"], header), 3);
  assert.equal(disabledButtons(["view", "control_databases"], header), 0);
});

test("rebuild and delete are off without the permission to delete databases", () => {
  const danger = (
    <DatabaseDanger db={{ id: "db_1", name: "main" } as DatabaseDTO} />
  );
  assert.equal(disabledButtons(["view"], danger), 3);
  // Transfer stays off: that one needs its own permission.
  assert.equal(disabledButtons(["view", "delete_databases"], danger), 1);
});
