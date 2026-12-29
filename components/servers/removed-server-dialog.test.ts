import { test } from "node:test";
import assert from "node:assert/strict";

import {
  closeRemovedServer,
  removedServer,
  showRemovedServer,
} from "./removed-server-dialog";

test("the uninstall command outlives the removed server's page, until it is closed", () => {
  assert.equal(removedServer(), null);
  showRemovedServer({ name: "eu-2", command: "curl uninstall" });
  assert.deepEqual(removedServer(), {
    name: "eu-2",
    command: "curl uninstall",
    open: true,
  });

  closeRemovedServer();
  assert.equal(removedServer()?.open, false);
  assert.equal(
    removedServer()?.command,
    "curl uninstall",
    "still shown while the dialog fades out",
  );
});
