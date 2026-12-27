import { afterEach, test } from "node:test";
import assert from "node:assert/strict";

import { setStoredPublicBaseUrl } from "../../public-url";
import { agentDownloadBase } from "./panel-address";

afterEach(() => {
  setStoredPublicBaseUrl(null);
  delete process.env.DEPLO_PANEL_PORT;
});

// A panel on 10.77.0.10, 26 Dec 2026: its agent refused the proxy's own certificate on every update.
test("an agent never downloads its update from an address it can't trust", () => {
  process.env.DEPLO_PANEL_PORT = "3001";
  setStoredPublicBaseUrl("https://deplo-0a4d000a.deplo.site");
  assert.equal(agentDownloadBase({ deploHost: true }), "http://127.0.0.1:3001");
  assert.equal(agentDownloadBase({}), null);
  setStoredPublicBaseUrl("https://100.102.78.26");
  assert.equal(agentDownloadBase({}), null);
  setStoredPublicBaseUrl("https://deplo-cb00710b.deplo.site");
  assert.equal(agentDownloadBase({}), "https://deplo-cb00710b.deplo.site");
});
