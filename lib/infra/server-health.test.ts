import { test } from "node:test";
import assert from "node:assert/strict";
import { status as GrpcStatus } from "@grpc/grpc-js";

import {
  AgentNeedsReinstallError,
  AgentOfflineError,
  AgentTooOldError,
  AgentUnreachableError,
} from "./agent-client/errors";
import {
  classifyServerHealth,
  serverErrorText,
  unreachableMessage,
  HEALTH_MESSAGES,
} from "./server-health";
import {
  ContractVersion,
  type HelloResponse,
} from "../agent/gen/index.deplo.agent.v1";
import {
  AGENT_REINSTALL_MESSAGE,
  LINK_OFFLINE_MESSAGE,
  cantReachDeploMessage,
} from "../agent-reachability";
import { AGENT_TOO_OLD_MESSAGE } from "../version";
import { userError } from "../i18n/user-error";

function hello(over: Partial<HelloResponse> = {}): HelloResponse {
  return {
    contractVersion: ContractVersion.CONTRACT_VERSION_V1,
    agentVersion: "1.2.3",
    dockerAvailable: true,
    dockerVersion: "27.0",
    capabilities: [],
    traefikRunning: true,
    ...over,
  } as HelloResponse;
}

test("a healthy Hello is online, with no message to explain away", () => {
  const h = classifyServerHealth(hello(), null);
  assert.equal(h.status, "online");
  assert.equal(h.message, null);
});

test("Docker unreachable is `warning`, not offline - the agent answered", () => {
  const h = classifyServerHealth(hello({ dockerAvailable: false }), null);
  assert.equal(h.status, "warning");
  assert.equal(h.message, HEALTH_MESSAGES.dockerDown);
});

test("Traefik being down is NOT a warning - a DB/worker host legitimately has none", () => {
  const h = classifyServerHealth(hello({ traefikRunning: false }), null);
  assert.equal(h.status, "online");
});

test("an unsupported contract version is `error` - the box is up, its agent is wrong", () => {
  const h = classifyServerHealth(
    hello({ contractVersion: ContractVersion.CONTRACT_VERSION_UNSPECIFIED }),
    null,
  );
  assert.equal(h.status, "error");
  assert.equal(h.message, HEALTH_MESSAGES.contract);
});

test("a server that does not answer is offline, and says only what to check", () => {
  for (const err of [
    new AgentUnreachableError("no connection", GrpcStatus.UNAVAILABLE),
    new AgentUnreachableError("deadline", GrpcStatus.DEADLINE_EXCEEDED),
    new AgentOfflineError("srv_1"),
  ]) {
    const h = classifyServerHealth(null, err);
    assert.equal(h.status, "offline");
    assert.equal(h.message, LINK_OFFLINE_MESSAGE, err.message);
  }
});

test("a cert-pin mismatch is `error`, NEVER offline - the peer answered, it just isn't ours", () => {
  const err = new AgentUnreachableError(
    "agent cert fingerprint mismatch: pinned abc123, got def456",
    GrpcStatus.UNAVAILABLE,
    true,
  );
  const h = classifyServerHealth(null, err);
  assert.equal(h.status, "error");
  assert.equal(h.message, HEALTH_MESSAGES.untrusted);
});

test("an agent that rejects OUR client cert (UNAUTHENTICATED) is a trust error too", () => {
  const err = new AgentUnreachableError(
    "unauthenticated",
    GrpcStatus.UNAUTHENTICATED,
    true,
  );
  assert.equal(classifyServerHealth(null, err).status, "error");
});

test("an application-level gRPC error is `error`", () => {
  const err = Object.assign(new Error("failed precondition"), {
    code: GrpcStatus.FAILED_PRECONDITION,
  });
  const h = classifyServerHealth(null, err);
  assert.equal(h.status, "error");
  assert.equal(h.message, HEALTH_MESSAGES.agentError);
});

test("the persisted message NEVER leaks the pinned fingerprint or the dial address", () => {
  const raw =
    "14 UNAVAILABLE: agent cert fingerprint mismatch: pinned deadbeefcafe, got 0badf00d (10.4.2.9:9443)";
  const messages = [
    classifyServerHealth(
      null,
      new AgentUnreachableError(raw, GrpcStatus.UNAVAILABLE, true),
    ),
    classifyServerHealth(
      null,
      new AgentUnreachableError(raw, GrpcStatus.UNAVAILABLE),
    ),
    classifyServerHealth(
      null,
      Object.assign(new Error(raw), { code: GrpcStatus.INTERNAL }),
    ),
  ].map((h) => h.message ?? "");

  for (const msg of messages) {
    assert.ok(!/fingerprint/i.test(msg), `leaked the word fingerprint: ${msg}`);
    assert.ok(
      !/deadbeefcafe|0badf00d/i.test(msg),
      `leaked cert material: ${msg}`,
    );
    assert.ok(!/10\.4\.2\.9|9443/.test(msg), `leaked the dial address: ${msg}`);
    assert.ok(
      Object.values(HEALTH_MESSAGES).includes(
        msg as (typeof HEALTH_MESSAGES)[keyof typeof HEALTH_MESSAGES],
      ),
      `message escaped the closed set: ${msg}`,
    );
  }
});

test("a dead host is named as offline, with what to check and not where it was dialed", () => {
  const msg = unreachableMessage(
    new AgentUnreachableError(
      "14 UNAVAILABLE: connect ECONNREFUSED 10.4.2.9:9443",
      GrpcStatus.UNAVAILABLE,
    ),
  );
  assert.equal(msg, `This server is offline. ${LINK_OFFLINE_MESSAGE}`);
});

test("a timeout, a trust failure and an expired certificate each get their own words", () => {
  const timedOut = unreachableMessage(
    new AgentUnreachableError("deadline", GrpcStatus.DEADLINE_EXCEEDED),
  );
  assert.match(timedOut ?? "", /in time/i);
  assert.equal(
    unreachableMessage(
      new AgentUnreachableError("handshake", GrpcStatus.UNAVAILABLE, true),
    ),
    HEALTH_MESSAGES.untrusted,
  );
  assert.equal(
    unreachableMessage(
      new AgentUnreachableError(
        "certificate has expired",
        GrpcStatus.UNAVAILABLE,
      ),
    ),
    HEALTH_MESSAGES.certExpired,
  );
});

test("our own throw sites keep their copy, and other errors are left alone", () => {
  assert.equal(
    unreachableMessage(
      new AgentUnreachableError("server eu-1 is not provisioned"),
    ),
    "server eu-1 is not provisioned",
  );
  assert.equal(unreachableMessage(new Error("npm run build exited 1")), null);
  assert.equal(unreachableMessage(null), null);
});

test("a linked server that is offline is told in plain words: the machine, on, the internet", () => {
  const sentence = HEALTH_MESSAGES.offline;
  assert.match(sentence, /machine is on and connected to the internet/);
  assert.doesNotMatch(sentence, /9443|port|firewall|inbound|outbound|agent/i);
});

test("a call that found no link fails as offline, in the same plain words", () => {
  const offline = new AgentOfflineError("srv_9f2c");
  assert.ok(offline instanceof AgentUnreachableError, "callers still see it");
  assert.deepEqual(classifyServerHealth(null, offline), {
    status: "offline",
    message: HEALTH_MESSAGES.offline,
  });
  const told = unreachableMessage(offline) ?? "";
  assert.match(told, /offline/);
  assert.ok(told.endsWith(HEALTH_MESSAGES.offline), told);
  assert.doesNotMatch(told, /srv_9f2c|agent/i, "no internal id or jargon");
});

test("a failed call reads as its reason, never as gRPC's status frame", () => {
  const grpc = (code: number, details: string) =>
    Object.assign(new Error(`${code} ${GrpcStatus[code]}: ${details}`), {
      code,
    });
  assert.match(
    serverErrorText(grpc(GrpcStatus.UNAVAILABLE, "No connection established")),
    /^This server is offline\./,
  );
  assert.equal(
    serverErrorText(grpc(GrpcStatus.INTERNAL, "dump failed: disk full")),
    "dump failed: disk full",
  );
  assert.equal(serverErrorText(new Error("App not found")), "App not found");
});

// The persisted status, the server pages and the client still word these in English: the keys say the same.
test("the keyed server messages say what the English constants say", () => {
  assert.equal(
    unreachableMessage(
      new AgentUnreachableError("deadline", GrpcStatus.DEADLINE_EXCEEDED),
    ),
    serverErrorText({ code: GrpcStatus.DEADLINE_EXCEEDED }),
  );
  assert.equal(
    unreachableMessage(new AgentNeedsReinstallError()),
    AGENT_REINSTALL_MESSAGE,
  );
  assert.equal(new AgentTooOldError("0.1.0").message, AGENT_TOO_OLD_MESSAGE);
  assert.equal(
    userError("servers.agent.cantReachDeplo").message,
    cantReachDeploMessage(null),
  );
  assert.equal(
    userError("servers.agent.cantReachDeploAt", { host: "deplo.acme.com" })
      .message,
    cantReachDeploMessage("deplo.acme.com"),
  );
});
