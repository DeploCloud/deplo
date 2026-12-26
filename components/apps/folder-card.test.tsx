import { test } from "node:test";
import assert from "node:assert/strict";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { FolderCard } from "./folder-card";

const card = (capabilities: string[]) =>
  renderServerView(
    <FolderCard
      folder={{
        id: "f1",
        name: "Shop",
        appCount: 0,
        capabilities,
        isOwner: false,
      }}
    />,
  );

test("the menu follows the folder's own permissions, one by one", () => {
  assert.match(card(["view", "organize_folders"]), /aria-label="Folder menu"/);
  assert.match(card(["view", "delete_folders"]), /aria-label="Folder menu"/);
  assert.doesNotMatch(card(["view"]), /aria-label="Folder menu"/);
});
