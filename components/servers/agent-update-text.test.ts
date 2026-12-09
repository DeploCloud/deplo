import { test } from "node:test";
import assert from "node:assert/strict";
import { createTranslator } from "next-intl";

import type { AgentUpdateDTO } from "@/lib/data/servers/agent-update-state";
import { messagesFor } from "@/lib/i18n/catalog";
import { agentUpdateText, unusableAgentsMessage } from "./agent-update-text";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "servers.agentUpdate",
});

const NOW = Date.parse("2026-10-20T10:00:00Z");
const failed = (patch: Partial<AgentUpdateDTO> = {}): AgentUpdateDTO => ({
  running: false,
  failed: true,
  gaveUp: false,
  attempts: 1,
  failure: "unreachable",
  lastError: "boom",
  firstFailedAt: new Date(NOW).toISOString(),
  nextRetryAt: new Date(NOW + 3.2 * 60_000).toISOString(),
  ...patch,
});

test("a usable server with nothing in flight says nothing", () => {
  assert.equal(agentUpdateText(t, null, "usable", NOW), null);
});

test("each state reads as one line, unusable first", () => {
  assert.equal(
    agentUpdateText(t, null, "updatable", NOW),
    "Unusable - Deplo is updating it",
  );
  assert.equal(
    agentUpdateText(t, failed(), "usable", NOW),
    "Update failed, retrying in 4 min",
  );
  assert.equal(
    agentUpdateText(t, failed({ failure: "busy" }), "usable", NOW),
    "Waiting for a deploy to finish, retrying in 4 min",
  );
  assert.equal(
    agentUpdateText(
      t,
      failed({ gaveUp: true, nextRetryAt: null }),
      "updatable",
      NOW,
    ),
    "Unusable - Update failed (gave up after 24 h)",
  );
  assert.equal(
    agentUpdateText(t, failed({ running: true }), "usable", NOW),
    "Updating the server agent",
  );
  // A release that broke it is never retried on its own (ADR-0043).
  assert.equal(
    agentUpdateText(
      t,
      failed({ failure: "no_return", gaveUp: true, nextRetryAt: null }),
      "usable",
      NOW,
    ),
    "Update stopped: the new server agent did not stay up",
  );
  assert.equal(
    agentUpdateText(
      t,
      failed({ nextRetryAt: new Date(NOW - 1).toISOString() }),
      "usable",
      NOW,
    ),
    "Update failed, retrying now",
  );
});

// Nothing Deplo does reaches it (ADR-0040), so nothing promises it an update.
test("a server only a reinstall brings back is told so, whatever its update did", () => {
  for (const update of [null, failed(), failed({ running: true })])
    assert.equal(
      agentUpdateText(t, update, "reinstall", NOW),
      "Unusable - reinstall its server agent",
    );
});

// It never reached Deplo (ADR-0041): a connection brings it back, not an update.
test("a server that hasn't connected to Deplo yet is told so, whatever its update did", () => {
  for (const update of [null, failed(), failed({ running: true })])
    assert.equal(
      agentUpdateText(t, update, "unlinked", NOW),
      "Unusable - it hasn't connected to Deplo yet",
    );
});

test("the banner names a server that hasn't connected to Deplo yet as such", () => {
  const ready = { name: "eu-1", reach: "updatable" as const };
  const stuck = { name: "eu-2", reach: "reinstall" as const };
  const blocked = { name: "eu-5", reach: "unlinked" as const };
  assert.equal(
    unusableAgentsMessage(t, [blocked]),
    "eu-5 hasn't connected to Deplo yet.",
  );
  assert.equal(
    unusableAgentsMessage(t, [blocked, { ...blocked, name: "eu-6" }]),
    "2 servers haven't connected to Deplo yet.",
  );
  assert.equal(
    unusableAgentsMessage(t, [ready, blocked]),
    "2 servers are unusable until their server agents update or connect to Deplo.",
  );
  assert.equal(
    unusableAgentsMessage(t, [blocked, stuck, ready]),
    "3 servers are unusable until their server agents update, are reinstalled or connect to Deplo.",
  );
});

test("the banner waits for an update only where one can come", () => {
  const ready = { name: "eu-1", reach: "updatable" as const };
  const stuck = { name: "eu-2", reach: "reinstall" as const };
  assert.equal(
    unusableAgentsMessage(t, [ready]),
    "eu-1 is unusable until its server agent updates.",
  );
  assert.equal(
    unusableAgentsMessage(t, [stuck]),
    "eu-2 is unusable until its server agent is reinstalled.",
  );
  assert.equal(
    unusableAgentsMessage(t, [ready, { ...ready, name: "eu-3" }]),
    "2 servers are unusable until their server agents update.",
  );
  assert.equal(
    unusableAgentsMessage(t, [ready, stuck]),
    "2 servers are unusable until their server agents update or are reinstalled.",
  );
  assert.equal(
    unusableAgentsMessage(t, [stuck, { ...stuck, name: "eu-4" }]),
    "2 servers are unusable until their server agents are reinstalled.",
  );
});
