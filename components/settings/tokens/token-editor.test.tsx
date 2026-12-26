import { test } from "node:test";
import assert from "node:assert/strict";

import { renderServerView } from "@/components/servers/server-test-helpers";
import type { ApiTokenDTO } from "@/lib/data/tokens/listing";
import { TokenEditor } from "./token-editor";

const TOKEN: ApiTokenDTO = {
  id: "tok_1",
  name: "CI",
  prefix: "deplo_ab",
  capabilities: ["view"],
  scoped: true,
  teamIds: [],
  projectIds: [],
  folderIds: [],
  appIds: [],
  teamsReached: [],
  instanceAdmin: false,
  oauthClientName: null,
  mcp: false,
  expiresAt: null,
  expired: false,
  lastUsedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const draw = (token: ApiTokenDTO) =>
  renderServerView(
    <TokenEditor
      mode="edit"
      token={token}
      tree={[
        {
          id: "team_1",
          name: "Acme",
          avatarUrl: null,
          projects: [],
          folders: [],
          looseApps: [],
        },
      ]}
      activeTeamId="team_1"
      canGrantInstanceAdmin={false}
      publicUrl=""
    />,
  );

test("a token whose places are all gone never reads as unlimited", () => {
  // The editor saves the empty scope it shows, and an empty scope is access to everything.
  const html = draw(TOKEN);
  assert.doesNotMatch(html, /Everything I can access/);
  assert.match(html, /Nothing left/);
  assert.match(html, /has been deleted/);
});

test("an unlimited token still reads as one", () => {
  assert.match(draw({ ...TOKEN, scoped: false }), /Everything I can access/);
});
