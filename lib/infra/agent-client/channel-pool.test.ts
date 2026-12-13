import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { connectivityState } from "@grpc/grpc-js";

import type {
  AgentClient,
  HelloResponse,
} from "../../agent/gen/index.deplo.agent.v1";
import {
  admitLink,
  doorClosed,
  doorOpened,
  linkEnded,
  linkGeneration,
  nextLinkId,
} from "../agent-link/registry";
import { serverChannel } from "./channel-pool";
import { AgentOfflineError } from "./errors";

// The registry outlives this file in its worker: an open door makes every later file read servers as offline.
afterEach(() => doorClosed());

// A dead leader and a dead member cost Deplo 10 s per call each, in turn: it adopted the next leader after 80 s.

test("a server silent for longer than the link wait fails a call at once, not after the wait", async () => {
  doorOpened(Date.now() - 60_000);
  const serverId = "srv_gone";
  const link = {
    id: nextLinkId(),
    serverId,
    pinnedFingerprint: "f".repeat(64),
    client: {} as AgentClient,
    hello: {} as HelloResponse,
    openedAt: Date.now() - 60_000,
    heardAt: () => Date.now() - 30_000,
    close: () => {},
  };
  assert.ok(admitLink(link, linkGeneration(serverId)));
  linkEnded(link, "silent");
  const started = Date.now();
  await assert.rejects(
    serverChannel(serverId, "f".repeat(64)),
    AgentOfflineError,
  );
  assert.ok(Date.now() - started < 3_000, `waited ${Date.now() - started} ms`);
});

function fakeLink(
  serverId: string,
  fingerprint: string,
  client: object = {},
  onClose: () => void = () => {},
) {
  return {
    id: nextLinkId(),
    serverId,
    pinnedFingerprint: fingerprint,
    client: client as AgentClient,
    hello: {} as HelloResponse,
    openedAt: Date.now(),
    heardAt: () => Date.now(),
    close: onClose,
  };
}

test("a pin read before the door promoted the next key keeps the link, once a re-read agrees", async () => {
  doorOpened(Date.now() - 60_000);
  const serverId = "srv_promoted";
  let closed = false;
  const link = fakeLink(serverId, "b".repeat(64), {}, () => (closed = true));
  assert.ok(admitLink(link, linkGeneration(serverId)));
  const channel = await serverChannel(serverId, "a".repeat(64), async () =>
    "b".repeat(64),
  );
  assert.equal(channel.client, link.client);
  assert.equal(closed, false);
  linkEnded(link, "done");
});

test("a link whose connection broke is passed over for the one replacing it", async () => {
  doorOpened(Date.now() - 60_000);
  const serverId = "srv_broken";
  const dead = fakeLink(serverId, "c".repeat(64), {
    getChannel: () => ({
      getConnectivityState: () => connectivityState.TRANSIENT_FAILURE,
    }),
  });
  assert.ok(admitLink(dead, linkGeneration(serverId)));
  const fresh = fakeLink(serverId, "c".repeat(64));
  setTimeout(() => admitLink(fresh, linkGeneration(serverId)), 50);
  const channel = await serverChannel(serverId, "c".repeat(64));
  assert.equal(channel.client, fresh.client);
  linkEnded(fresh, "done");
});
