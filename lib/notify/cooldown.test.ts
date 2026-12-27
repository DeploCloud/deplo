import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { shouldFire, __resetCooldowns } from "./cooldown";

beforeEach(() => __resetCooldowns());

test("the first observation always fires", () => {
  assert.equal(shouldFire("server_offline", "server:a", "offline", 0), true);
});

test("the same state inside the cooldown stays quiet", () => {
  shouldFire("server_offline", "server:a", "offline", 0);
  assert.equal(
    shouldFire("server_offline", "server:a", "offline", 60_000),
    false,
  );
});

test("a state CHANGE fires immediately - this is the recovery edge", () => {
  shouldFire("server_offline", "server:a", "offline", 0);
  assert.equal(shouldFire("server_offline", "server:a", "online", 1_000), true);
});

test("the same state fires again once the cooldown has passed", () => {
  shouldFire("server_offline", "server:a", "offline", 0);
  assert.equal(
    shouldFire("server_offline", "server:a", "offline", 31 * 60_000),
    true,
  );
});

test("two subjects do not share a slot", () => {
  shouldFire("server_offline", "server:a", "offline", 0);
  assert.equal(shouldFire("server_offline", "server:b", "offline", 0), true);
});

test("two alert kinds about the same subject do not share a slot", () => {
  shouldFire("server_offline", "server:a", "offline", 0);
  assert.equal(shouldFire("app_crash_loop", "server:a", "offline", 0), true);
});

test("an update nag uses the version as its state, so a new release re-fires", () => {
  assert.equal(
    shouldFire("deplo_update_available", "deplo-update", "1.2.0", 0),
    true,
  );
  assert.equal(
    shouldFire("deplo_update_available", "deplo-update", "1.2.0", 86_400_000),
    false,
  );
  assert.equal(
    shouldFire("deplo_update_available", "deplo-update", "1.3.0", 86_400_001),
    true,
  );
});

test("a security fix nags again after three days, not before", () => {
  const day = 86_400_000;
  assert.equal(shouldFire("deplo_security_fix", "x", "v1.2.0", 0), true);
  assert.equal(
    shouldFire("deplo_security_fix", "x", "v1.2.0", 3 * day - 1),
    false,
  );
  assert.equal(shouldFire("deplo_security_fix", "x", "v1.2.0", 3 * day), true);
});

test("a broken git connection is repeated once a day, not on every sweep", () => {
  const hour = 60 * 60_000;
  const fire = (at: number) =>
    shouldFire("git_connection_failing", "gitconn:a", "failing", at);
  assert.equal(fire(0), true);
  assert.equal(fire(6 * hour), false);
  assert.equal(fire(24 * hour), true);
});
