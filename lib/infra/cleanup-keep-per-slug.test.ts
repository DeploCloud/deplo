import { test } from "node:test";
import assert from "node:assert/strict";

import {
  compensateKeepPerSlug,
  dropUnsupportedScopes,
  normalizeCleanupResponse,
} from "./agent-client/docker-cleanup";
import {
  CleanupScope,
  ContractVersion,
} from "../agent/gen/index.deplo.agent.v1";
import type {
  DockerCleanupRequest,
  HelloResponse,
} from "../agent/gen/index.deplo.agent.v1";

const hello = (caps: string[]): HelloResponse => ({
  contractVersion: ContractVersion.CONTRACT_VERSION_V1,
  agentVersion: "1.25.0",
  dockerAvailable: true,
  dockerVersion: "27",
  capabilities: caps,
  traefikRunning: true,
  hostArch: "amd64",
  publicAddresses: [],
  outgoingAddresses: [],
  listening: false,
  diskQuota: "",
  diskQuotaReason: "",
});

const req = (
  over: Partial<DockerCleanupRequest> = {},
): DockerCleanupRequest => ({
  scopes: [CleanupScope.CLEANUP_SCOPE_UNUSED_APP_IMAGES],
  dryRun: false,
  minAgeHours: 24,
  keepImagesPerApp: 1,
  keepPerSlug: {},
  liveSlugs: [],
  liveNetworks: [],
  ...over,
});

test("a capable agent gets the map untouched", async () => {
  const input = req({ keepPerSlug: { web: 4, api: 2 } });
  const out = compensateKeepPerSlug(input, hello(["cleanup.keep-per-slug"]));
  assert.deepEqual(out.keepPerSlug, { web: 4, api: 2 });
  assert.equal(out.keepImagesPerApp, 1);
});

test("an old agent gets the map dropped and the scalar raised to its deepest value", async () => {
  const out = compensateKeepPerSlug(
    req({ keepPerSlug: { web: 4, api: 2 } }),
    hello(["docker-cleanup"]),
  );
  assert.equal(out.keepImagesPerApp, 4);
  assert.deepEqual(out.keepPerSlug, {});
});

test("the compensation never LOWERS the scalar an old agent was already sent", async () => {
  const out = compensateKeepPerSlug(
    req({ keepImagesPerApp: 9, keepPerSlug: { web: 2 } }),
    hello(["docker-cleanup"]),
  );
  assert.equal(out.keepImagesPerApp, 9);
});

test("a request with no map is passed through by either agent, unchanged", async () => {
  const input = req();
  assert.equal(compensateKeepPerSlug(input, hello(["docker-cleanup"])), input);
  assert.equal(
    compensateKeepPerSlug(input, hello(["cleanup.keep-per-slug"])),
    input,
  );
});

test("an agent that advertises no capabilities at all is treated as old", async () => {
  const out = compensateKeepPerSlug(
    req({ keepPerSlug: { web: 6 } }),
    hello([]),
  );
  assert.equal(out.keepImagesPerApp, 6);
  assert.deepEqual(out.keepPerSlug, {});
});

test("an old agent keeps the scopes it knows and loses only the new ones", () => {
  const out = dropUnsupportedScopes(
    req({
      scopes: [
        CleanupScope.CLEANUP_SCOPE_BUILD_CACHE,
        CleanupScope.CLEANUP_SCOPE_LEFTOVER_APP_FILES,
        CleanupScope.CLEANUP_SCOPE_LEFTOVER_NETWORKS,
        CleanupScope.CLEANUP_SCOPE_UNUSED_PULLED_IMAGES,
      ],
      liveSlugs: ["web", "db-shop"],
    }),
    hello(["docker-cleanup"]),
  );
  assert.deepEqual(out.scopes, [CleanupScope.CLEANUP_SCOPE_BUILD_CACHE]);
  assert.deepEqual(out.liveSlugs, ["web", "db-shop"]);
});

test("each gated scope needs ITS capability, not just any newer one", () => {
  const out = dropUnsupportedScopes(
    req({
      scopes: [
        CleanupScope.CLEANUP_SCOPE_LEFTOVER_APP_FILES,
        CleanupScope.CLEANUP_SCOPE_LEFTOVER_NETWORKS,
      ],
    }),
    hello(["cleanup.leftover-files"]),
  );
  assert.deepEqual(out.scopes, [CleanupScope.CLEANUP_SCOPE_LEFTOVER_APP_FILES]);
});

test("an agent without the anonymous-volume scope gets its buildkit subset", () => {
  const out = dropUnsupportedScopes(
    req({ scopes: [CleanupScope.CLEANUP_SCOPE_ORPHAN_VOLUMES] }),
    hello(["docker-cleanup"]),
  );
  assert.deepEqual(out.scopes, [
    CleanupScope.CLEANUP_SCOPE_ORPHAN_BUILDKIT_CACHE,
  ]);
});

test("a capable agent gets every scope and the list untouched", () => {
  const input = req({
    scopes: [
      CleanupScope.CLEANUP_SCOPE_LEFTOVER_APP_FILES,
      CleanupScope.CLEANUP_SCOPE_LEFTOVER_NETWORKS,
      CleanupScope.CLEANUP_SCOPE_ORPHAN_VOLUMES,
      CleanupScope.CLEANUP_SCOPE_UNUSED_PULLED_IMAGES,
    ],
    liveSlugs: ["web"],
  });
  const out = dropUnsupportedScopes(
    input,
    hello([
      "cleanup.leftover-files",
      "cleanup.leftover-networks",
      "cleanup.orphan-volumes",
      "cleanup.pulled-images",
      "cleanup.safe-prune",
    ]),
  );
  assert.equal(out, input);
});

test("older agents still sweep BuildKit volumes alongside anonymous volumes", () => {
  const out = dropUnsupportedScopes(
    req({ scopes: [CleanupScope.CLEANUP_SCOPE_ORPHAN_VOLUMES] }),
    hello(["docker-cleanup", "cleanup.orphan-volumes"]),
  );
  assert.deepEqual(out.scopes, [
    CleanupScope.CLEANUP_SCOPE_ORPHAN_BUILDKIT_CACHE,
    CleanupScope.CLEANUP_SCOPE_ORPHAN_VOLUMES,
  ]);
});

test("older pulled-image cleanup is withheld until local images are protected", () => {
  const out = dropUnsupportedScopes(
    req({ scopes: [CleanupScope.CLEANUP_SCOPE_UNUSED_PULLED_IMAGES] }),
    hello(["docker-cleanup", "cleanup.pulled-images"]),
  );
  assert.deepEqual(out.scopes, []);
});

test("scope errors override legacy success and preserve reclaimed bytes", () => {
  const input = req();
  const out = normalizeCleanupResponse(input, input, {
    ok: true,
    error: "",
    reclaimedBytes: 123,
    results: [
      {
        scope: input.scopes[0],
        reclaimedBytes: 123,
        itemsRemoved: 1,
        items: [],
        skipped: false,
        error: "permission denied",
      },
    ],
  });
  assert.equal(out.ok, false);
  assert.equal(out.reclaimedBytes, 123);
  assert.match(out.error, /permission denied/);
});

test("unsupported scopes explain that the agent needs updating", () => {
  const input = req({
    scopes: [CleanupScope.CLEANUP_SCOPE_UNUSED_PULLED_IMAGES],
  });
  const out = normalizeCleanupResponse(input, req({ scopes: [] }), {
    ok: true,
    error: "",
    reclaimedBytes: 0,
    results: [],
  });
  assert.equal(out.ok, false);
  assert.equal(out.results[0].skipped, true);
  assert.match(out.error, /Update the server agent/);
});

test("missing results fail unless the legacy volume fallback was used", () => {
  const modern = CleanupScope.CLEANUP_SCOPE_ORPHAN_VOLUMES;
  const legacy = CleanupScope.CLEANUP_SCOPE_ORPHAN_BUILDKIT_CACHE;
  const input = req({ scopes: [modern] });
  const response = {
    ok: true,
    error: "",
    reclaimedBytes: 10,
    results: [
      {
        scope: legacy,
        reclaimedBytes: 10,
        itemsRemoved: 1,
        items: [],
        skipped: false,
        error: "",
      },
    ],
  };
  assert.equal(
    normalizeCleanupResponse(input, req({ scopes: [legacy] }), response).ok,
    true,
  );
  const missing = normalizeCleanupResponse(
    input,
    req({ scopes: [legacy, modern] }),
    response,
  );
  assert.equal(missing.ok, false);
  assert.match(missing.error, /did not report/);
});
