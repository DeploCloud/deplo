import { test } from "node:test";
import assert from "node:assert/strict";
import { status as GrpcStatus } from "@grpc/grpc-js";

import {
  AgentOfflineError,
  AgentUnreachableError,
} from "./agent-client/errors";
import { LINK_OFFLINE_MESSAGE } from "../agent-reachability";
import { BUILD_METHODS } from "./server-readiness/agent-checks";
import { classifyServerReadiness } from "./server-readiness/classify";
import {
  READINESS_DETAILS,
  READINESS_HINTS,
  READINESS_MESSAGES,
} from "./server-readiness/messages";
import type {
  ReadinessCheck,
  ReadinessProbe,
  ReadinessReport,
} from "./server-readiness/types";
import { readinessVerdict } from "./server-readiness/verdict";
import {
  ContractVersion,
  type HelloResponse,
  type HostMetrics,
} from "../agent/gen/index.deplo.agent.v1";
import type { Server } from "../types/server";

const ALL_CAPS = [
  "deploy.dockerfile",
  "deploy.image",
  "deploy.compose.single",
  "deploy.compose.multi",
  "deploy.compose.source",
  "deploy.railpack",
  "metrics",
  "container-stats",
  "self-update",
  "backup",
  "checkport",
  "volume-copy",
  "volume-copy-hardened",
  "files-copy",
  "deploy.registry-auth",
];

function hello(over: Partial<HelloResponse> = {}): HelloResponse {
  return {
    contractVersion: ContractVersion.CONTRACT_VERSION_V1,
    agentVersion: "1.1.0",
    dockerAvailable: true,
    dockerVersion: "27.0",
    capabilities: [...ALL_CAPS],
    traefikRunning: true,
    hostArch: "amd64",
    publicAddresses: [],
    outgoingAddresses: [],
    listening: false,
    diskQuota: "",
    diskQuotaReason: "",
    ...over,
  };
}

const GB = 1024 ** 3;

function metrics(over: Partial<HostMetrics> = {}): HostMetrics {
  return {
    cpu: 0,
    cpuCores: 0,
    memUsed: 0,
    memTotal: 0,
    memPct: 0,
    memFree: 0,
    memCache: 0,
    diskUsed: 20 * GB,
    diskTotal: 100 * GB,
    diskPct: 20,
    netRx: 0,
    netTx: 0,
    load1: 0,
    load5: 0,
    load15: 0,
    uptimeSec: 0,
    runningContainers: 0,
    ...over,
  };
}

function srv(over: Partial<Server> = {}): Server {
  return {
    id: "srv_1",
    name: "eu-west-1",
    host: "10.0.0.5",
    type: "remote",
    status: "online",
    ip: "10.0.0.5",
    dockerVersion: "27.0",
    traefikEnabled: true,
    cpuCores: 4,
    memoryMb: 8192,
    diskGb: 100,
    allTeams: true,
    storageOnly: false,
    buildOnly: false,
    buildFallback: null,
    generatedAddressFamily: null,
    preferredAddress: null,
    importOnly: false,
    uninstallPending: false,
    uninstallError: "",
    hostArch: "amd64",
    deployConcurrency: 1,
    createdAt: "2026-07-01T00:00:00.000Z",
    agent: {
      certFingerprint: "fp_1",
      certPem: "pem",
      version: "1.1.0",
    },
    ...over,
  };
}

function probe(over: Partial<ReadinessProbe> = {}): ReadinessProbe {
  return {
    server: srv(),
    grantedTeamCount: 0,
    observedAt: "2026-07-13T10:00:00.000Z",
    hello: hello(),
    helloError: null,
    port80: { kind: "held" },
    port443: { kind: "held" },
    metrics: metrics(),
    ...over,
  };
}

const byId = (r: ReadinessReport, id: string) =>
  r.checks.find((c) => c.id === id)!;
const countOf = (r: ReadinessReport, sev: ReadinessCheck["severity"]) =>
  r.checks.filter((c) => c.severity === sev).length;

test("a fully-installed host is `ready` - every check passed", () => {
  const r = classifyServerReadiness(probe());
  assert.equal(r.verdict, "ready");
  assert.equal(countOf(r, "fail"), 0);
  assert.equal(countOf(r, "warn"), 0);
  assert.equal(r.summary, "Ready to deploy - every check passed.");
  assert.equal(r.serverId, "srv_1");
  assert.equal(r.serverName, "eu-west-1");
  assert.equal(r.checkedAt, "2026-07-13T10:00:00.000Z");
});

test("no agent yet → `provisioning`, and we never pretend to have dialed", () => {
  const r = classifyServerReadiness(
    probe({ server: srv({ agent: undefined }) }),
  );
  assert.equal(r.verdict, "provisioning");
  assert.deepEqual(
    r.checks.map((c) => c.id),
    ["agent.bootstrap", "config.teamAccess", "config.deployConcurrency"],
  );
  assert.equal(byId(r, "agent.bootstrap").severity, "warn");
  assert.equal(
    byId(r, "agent.bootstrap").detail,
    READINESS_MESSAGES.notProvisioned,
  );
});

test("a trust-revoked server (certFingerprint: '') is fenced exactly like an unprovisioned one", () => {
  const server = srv({
    agent: { certFingerprint: "", certPem: "", version: "" },
  });
  const r = classifyServerReadiness(probe({ server }));
  assert.equal(r.verdict, "provisioning");
  assert.deepEqual(
    r.checks.map((c) => c.id),
    ["agent.bootstrap", "config.teamAccess", "config.deployConcurrency"],
  );
  assert.equal(byId(r, "agent.bootstrap").severity, "warn");
});

test("an unreachable agent produces ONE failed row, not a wall of grey skips", () => {
  const r = classifyServerReadiness(
    probe({
      hello: null,
      helloError: new AgentUnreachableError(
        "no connection",
        GrpcStatus.UNAVAILABLE,
      ),
      port80: { kind: "skipped" },
      port443: { kind: "skipped" },
      metrics: null,
    }),
  );
  assert.equal(r.verdict, "not_ready");
  assert.equal(countOf(r, "fail"), 1);
  assert.equal(byId(r, "agent.hello").severity, "fail");
  assert.equal(byId(r, "agent.hello").detail, READINESS_MESSAGES.offline);
  for (const g of ["docker", "routing", "capacity", "build"]) {
    assert.equal(
      r.checks.some((c) => c.group === g),
      false,
      `fabricated a ${g} row for an agent that never answered`,
    );
  }
});

test("an agent that does not answer is a machine to check, never a port to open", () => {
  for (const helloError of [
    new AgentUnreachableError("no connection", GrpcStatus.UNAVAILABLE),
    new AgentUnreachableError("deadline", GrpcStatus.DEADLINE_EXCEEDED),
  ]) {
    const row = byId(
      classifyServerReadiness(probe({ hello: null, helloError })),
      "agent.hello",
    );
    assert.match(row.hint ?? "", /on and connected to the internet/);
    assert.doesNotMatch(
      `${row.detail} ${row.hint}`,
      /\bport\b|9443|firewall|inbound|outbound/i,
    );
  }
});

test("an offline server's handshake says it is offline and what to check, nothing more", () => {
  for (const helloError of [
    new AgentOfflineError("srv_1"),
    new AgentUnreachableError("no connection", GrpcStatus.UNAVAILABLE),
  ]) {
    const row = byId(
      classifyServerReadiness(probe({ hello: null, helloError })),
      "agent.hello",
    );
    assert.equal(row.detail, "This server is offline.");
    assert.equal(row.hint, LINK_OFFLINE_MESSAGE);
  }
});

test("a deadline overrun says so specifically", () => {
  const r = classifyServerReadiness(
    probe({
      hello: null,
      helloError: new AgentUnreachableError(
        "deadline",
        GrpcStatus.DEADLINE_EXCEEDED,
      ),
    }),
  );
  assert.equal(byId(r, "agent.hello").detail, READINESS_MESSAGES.timedOut);
});

test("a cert-pin mismatch is `untrusted`, NEVER 'did not answer' - the peer answered, it just isn't ours", () => {
  const r = classifyServerReadiness(
    probe({
      hello: null,
      helloError: new AgentUnreachableError(
        "agent cert fingerprint mismatch",
        GrpcStatus.UNAVAILABLE,
        true,
      ),
    }),
  );
  assert.equal(byId(r, "agent.hello").severity, "fail");
  assert.equal(byId(r, "agent.hello").detail, READINESS_MESSAGES.untrusted);
  assert.equal(byId(r, "agent.hello").hint, READINESS_HINTS.reissue);
});

test("an application-level gRPC error is the generic agent error", () => {
  const err = Object.assign(new Error("failed precondition"), {
    code: GrpcStatus.FAILED_PRECONDITION,
  });
  const r = classifyServerReadiness(probe({ hello: null, helloError: err }));
  assert.equal(byId(r, "agent.hello").detail, READINESS_MESSAGES.agentError);
});

test("a contract mismatch fails the protocol row and trusts NOTHING else the agent said", () => {
  const r = classifyServerReadiness(
    probe({
      hello: hello({
        contractVersion: ContractVersion.CONTRACT_VERSION_UNSPECIFIED,
      }),
    }),
  );
  assert.equal(byId(r, "agent.hello").severity, "pass");
  assert.equal(byId(r, "agent.contract").severity, "fail");
  assert.equal(byId(r, "agent.contract").detail, READINESS_MESSAGES.contract);
  assert.equal(r.verdict, "not_ready");
  for (const g of ["docker", "routing", "capacity", "build"]) {
    assert.equal(
      r.checks.some((c) => c.group === g),
      false,
      `reported a ${g} row from an agent speaking a protocol we don't understand`,
    );
  }
});

test("a report NEVER leaks the pinned fingerprint or the dial address, in ANY failure branch", () => {
  const raw =
    "14 UNAVAILABLE: agent cert fingerprint mismatch: pinned deadbeefcafe, got 0badf00d (10.4.2.9:9443)";
  const reports = [
    classifyServerReadiness(
      probe({
        hello: null,
        helloError: new AgentUnreachableError(
          raw,
          GrpcStatus.UNAVAILABLE,
          true,
        ),
      }),
    ),
    classifyServerReadiness(
      probe({
        hello: null,
        helloError: new AgentUnreachableError(raw, GrpcStatus.UNAVAILABLE),
      }),
    ),
    classifyServerReadiness(
      probe({
        hello: null,
        helloError: Object.assign(new Error(raw), {
          code: GrpcStatus.INTERNAL,
        }),
      }),
    ),
  ];

  const closed: string[] = Object.values(READINESS_MESSAGES);
  for (const r of reports) {
    for (const c of r.checks) {
      for (const s of [c.detail, c.hint ?? ""]) {
        assert.ok(!/fingerprint/i.test(s), `leaked the word fingerprint: ${s}`);
        assert.ok(
          !/deadbeefcafe|0badf00d/i.test(s),
          `leaked cert material: ${s}`,
        );
        assert.ok(!/10\.4\.2\.9|9443/.test(s), `leaked the dial address: ${s}`);
      }
      if (c.severity === "fail")
        assert.ok(
          closed.includes(c.detail),
          `failure detail escaped the closed set: ${c.detail}`,
        );
    }
    assert.ok(!/deadbeefcafe|0badf00d|9443/.test(r.summary));
  }
});

test("Docker down fails the engine row AND SKIPS Traefik - the agent forces traefikRunning false, so we never looked", () => {
  const r = classifyServerReadiness(
    probe({ hello: hello({ dockerAvailable: false, traefikRunning: false }) }),
  );
  assert.equal(byId(r, "docker.available").severity, "fail");
  assert.equal(
    byId(r, "docker.available").detail,
    READINESS_MESSAGES.dockerDown,
  );
  assert.equal(byId(r, "routing.traefik").severity, "skip");
  assert.equal(
    byId(r, "routing.traefik").detail,
    READINESS_MESSAGES.traefikUnknown,
  );
  assert.equal(r.verdict, "not_ready");
});

test("Traefik being down (with Docker up) is a WARN, never a fail - a DB/worker host legitimately has none", () => {
  const r = classifyServerReadiness(
    probe({
      hello: hello({ traefikRunning: false }),
      port80: { kind: "free" },
      port443: { kind: "free" },
    }),
  );
  assert.equal(byId(r, "routing.traefik").severity, "warn");
  assert.equal(
    byId(r, "routing.traefik").detail,
    READINESS_MESSAGES.traefikDown,
  );
  assert.equal(r.verdict, "degraded");
  assert.equal(countOf(r, "fail"), 0);
});

test("Traefik up + both web ports held → both port rows pass", () => {
  const r = classifyServerReadiness(probe());
  assert.equal(byId(r, "routing.port80").severity, "pass");
  assert.equal(
    byId(r, "routing.port80").detail,
    READINESS_DETAILS.portHeldWithTraefik(80),
  );
  assert.equal(byId(r, "routing.port443").severity, "pass");
  assert.equal(
    byId(r, "routing.port443").detail,
    READINESS_DETAILS.portHeldWithTraefik(443),
  );
});

test("Traefik up but :80 free → warn: it is up and not publishing the web ports", () => {
  const r = classifyServerReadiness(probe({ port80: { kind: "free" } }));
  assert.equal(byId(r, "routing.port80").severity, "warn");
  assert.equal(
    byId(r, "routing.port80").detail,
    READINESS_DETAILS.portFreeWithTraefik(80),
  );
  assert.equal(byId(r, "routing.port443").severity, "pass");
  assert.equal(byId(r, "routing.port80").hint, READINESS_HINTS.publishWebPorts);
  assert.ok(!/^Normal for/.test(byId(r, "routing.port80").hint!));
});

test("Traefik down but :80 held → warn: another process owns the web port, so Traefik cannot bind it", () => {
  const r = classifyServerReadiness(
    probe({ hello: hello({ traefikRunning: false }) }),
  );
  assert.equal(byId(r, "routing.port80").severity, "warn");
  assert.equal(
    byId(r, "routing.port80").detail,
    READINESS_DETAILS.portHeldNoTraefik(80),
  );
  assert.equal(byId(r, "routing.port80").hint, READINESS_HINTS.freeWebPort);
});

test("Traefik down + :80 free is INFO, not a second warn - the Traefik row already carries it", () => {
  const r = classifyServerReadiness(
    probe({
      hello: hello({ traefikRunning: false }),
      port80: { kind: "free" },
      port443: { kind: "free" },
    }),
  );
  assert.equal(byId(r, "routing.port80").severity, "info");
  assert.equal(
    byId(r, "routing.port80").detail,
    READINESS_DETAILS.portFreeNoTraefik(80),
  );
  assert.equal(byId(r, "routing.port443").severity, "info");
  assert.equal(countOf(r, "warn"), 1);
});

test("CheckPort unsupported → both port rows skip, and a skip NEVER moves the verdict", () => {
  const r = classifyServerReadiness(
    probe({
      port80: { kind: "unsupported" },
      port443: { kind: "unsupported" },
    }),
  );
  assert.equal(r.verdict, "ready");
  assert.equal(byId(r, "routing.port80").severity, "skip");
  assert.equal(
    byId(r, "routing.port80").detail,
    READINESS_DETAILS.portUnsupported(80),
  );
  assert.equal(byId(r, "routing.port80").hint, READINESS_HINTS.updateAgent);
  assert.equal(byId(r, "routing.port443").severity, "skip");
  assert.equal(
    byId(r, "routing.port443").detail,
    READINESS_DETAILS.portUnsupported(443),
  );
});

test("an agent missing deploy.compose.source warns on THAT row only", () => {
  const caps = ALL_CAPS.filter((c) => c !== "deploy.compose.source");
  const r = classifyServerReadiness(
    probe({ hello: hello({ capabilities: caps }) }),
  );
  const row = byId(r, "build.compose-source");
  assert.equal(row.severity, "warn");
  assert.equal(row.detail, READINESS_DETAILS.buildMissing("Docker Compose"));
  assert.equal(row.hint, READINESS_HINTS.updateAgent);
  const others = r.checks.filter(
    (c) => c.group === "build" && c.id !== "build.compose-source",
  );
  assert.equal(others.length, BUILD_METHODS.length - 1);
  assert.ok(others.every((c) => c.severity === "pass"));
  assert.equal(r.verdict, "degraded");
});

test("an older agent that still offers the retired builders gets no row for them", () => {
  const r = classifyServerReadiness(
    probe({
      hello: hello({
        capabilities: [
          ...ALL_CAPS,
          "deploy.static",
          "deploy.nixpacks",
          "deploy.buildpacks",
        ],
      }),
    }),
  );
  assert.deepEqual(
    r.checks.filter((c) => c.group === "build").map((c) => c.label),
    [
      "Dockerfile",
      "Prebuilt image",
      "Compose stack",
      "Docker Compose",
      "Railpack",
    ],
  );
});

test("an agent with NO capability list gets one honest skip, not seven fabricated warns", () => {
  const r = classifyServerReadiness(
    probe({ hello: hello({ capabilities: [] }) }),
  );
  const build = r.checks.filter((c) => c.group === "build");
  assert.equal(build.length, 1);
  assert.equal(build[0].id, "build.unknown");
  assert.equal(build[0].severity, "skip");
  assert.equal(byId(r, "agent.features").severity, "skip");
  assert.equal(
    byId(r, "agent.features").detail,
    READINESS_MESSAGES.featuresUnknown,
  );
});

test("disk headroom: 20% passes, 92% warns, 97% fails the whole report", () => {
  const ok = classifyServerReadiness(probe());
  assert.equal(byId(ok, "capacity.disk").severity, "pass");

  const low = classifyServerReadiness(
    probe({
      metrics: metrics({ diskPct: 92, diskUsed: 92 * GB, diskTotal: 100 * GB }),
    }),
  );
  assert.equal(byId(low, "capacity.disk").severity, "warn");
  assert.equal(byId(low, "capacity.disk").hint, READINESS_HINTS.freeDisk);
  assert.equal(low.verdict, "degraded");

  const critical = classifyServerReadiness(
    probe({
      metrics: metrics({ diskPct: 97, diskUsed: 97 * GB, diskTotal: 100 * GB }),
    }),
  );
  assert.equal(byId(critical, "capacity.disk").severity, "fail");
  assert.equal(critical.verdict, "not_ready");
});

test("diskTotal === 0 means statfs FAILED - that is a skip, never '0% used'", () => {
  const r = classifyServerReadiness(
    probe({ metrics: metrics({ diskTotal: 0, diskUsed: 0, diskPct: 0 }) }),
  );
  assert.equal(byId(r, "capacity.disk").severity, "skip");
  assert.equal(
    byId(r, "capacity.disk").detail,
    READINESS_MESSAGES.diskUnmeasured,
  );
  assert.equal(r.verdict, "ready");
});

test("no metrics at all → the disk row is skipped, and says so", () => {
  const r = classifyServerReadiness(probe({ metrics: null }));
  assert.equal(byId(r, "capacity.disk").severity, "skip");
  assert.equal(
    byId(r, "capacity.disk").detail,
    READINESS_MESSAGES.metricsUnavailable,
  );
});

test("an unset disk_pct (proto3 default 0) is classified from used/total, never a green 98%-full pass", () => {
  for (const diskPct of [0, Number.NaN]) {
    const r = classifyServerReadiness(
      probe({
        metrics: metrics({ diskPct, diskUsed: 98 * GB, diskTotal: 100 * GB }),
      }),
    );
    assert.equal(
      byId(r, "capacity.disk").severity,
      "fail",
      `diskPct=${diskPct}`,
    );
    assert.equal(r.verdict, "not_ready");
  }
});

test("the disk percentage shown is the one classified - a fraction never crosses a threshold on display", () => {
  const warn = classifyServerReadiness(
    probe({
      metrics: metrics({
        diskPct: 94.7,
        diskUsed: 94.7 * GB,
        diskTotal: 100 * GB,
      }),
    }),
  );
  assert.equal(byId(warn, "capacity.disk").severity, "warn");
  assert.match(byId(warn, "capacity.disk").detail, /is 94% full/);

  const ok = classifyServerReadiness(
    probe({
      metrics: metrics({
        diskPct: 89.7,
        diskUsed: 89.7 * GB,
        diskTotal: 100 * GB,
      }),
    }),
  );
  assert.equal(byId(ok, "capacity.disk").severity, "pass");
  assert.match(byId(ok, "capacity.disk").detail, /is 89% full/);
});

test("a restricted server with zero team grants can never receive a deploy → FAIL", () => {
  const none = classifyServerReadiness(
    probe({ server: srv({ allTeams: false }), grantedTeamCount: 0 }),
  );
  assert.equal(byId(none, "config.teamAccess").severity, "fail");
  assert.equal(
    byId(none, "config.teamAccess").detail,
    READINESS_MESSAGES.noTeamAccess,
  );
  assert.equal(none.verdict, "not_ready");

  const some = classifyServerReadiness(
    probe({ server: srv({ allTeams: false }), grantedTeamCount: 2 }),
  );
  assert.equal(byId(some, "config.teamAccess").severity, "info");
  assert.equal(
    byId(some, "config.teamAccess").detail,
    "2 teams can deploy to this server.",
  );
  assert.equal(some.verdict, "ready");
});

test("a `fail` outranks `provisioning` - an unreachable, ungranted server is NOT ready", () => {
  const r = classifyServerReadiness(
    probe({
      server: srv({ agent: undefined, allTeams: false }),
      grantedTeamCount: 0,
    }),
  );
  assert.equal(r.verdict, "not_ready");
  assert.equal(r.summary, "Not ready to deploy - 1 check failed.");
});

test("agent version: reported as a neutral fact, never as 'you are behind'", () => {
  const older = classifyServerReadiness(
    probe({ hello: hello({ agentVersion: "1.0.0" }) }),
  );
  assert.equal(byId(older, "agent.version").severity, "pass");
  assert.equal(
    byId(older, "agent.version").detail,
    READINESS_DETAILS.versionRunning("1.0.0"),
  );
  assert.equal(byId(older, "agent.version").hint, undefined);

  const current = classifyServerReadiness(probe());
  assert.equal(byId(current, "agent.version").severity, "pass");
  assert.equal(
    byId(current, "agent.version").detail,
    READINESS_DETAILS.versionRunning("1.1.0"),
  );

  const dev = classifyServerReadiness(
    probe({ hello: hello({ agentVersion: "dev" }) }),
  );
  assert.equal(byId(dev, "agent.version").severity, "info");
  assert.equal(
    byId(dev, "agent.version").detail,
    READINESS_DETAILS.versionUncomparable("dev"),
  );

  const missing = classifyServerReadiness(
    probe({ hello: hello({ agentVersion: "" }) }),
  );
  assert.equal(byId(missing, "agent.version").severity, "info");
  assert.equal(
    byId(missing, "agent.version").detail,
    READINESS_DETAILS.versionUnreported,
  );
});

test("readinessVerdict: fail beats everything, skips alone leave `ready`, provisioning outranks warn", () => {
  const row = (severity: ReadinessCheck["severity"]): ReadinessCheck => ({
    id: `x.${severity}`,
    group: "agent",
    label: "x",
    severity,
    detail: "d",
  });
  assert.equal(
    readinessVerdict([row("fail"), row("warn")], { provisioning: false }),
    "not_ready",
  );
  assert.equal(
    readinessVerdict([row("fail")], { provisioning: true }),
    "not_ready",
  );
  assert.equal(
    readinessVerdict([row("skip"), row("pass")], { provisioning: false }),
    "ready",
  );
  assert.equal(
    readinessVerdict([row("warn")], { provisioning: true }),
    "provisioning",
  );
  assert.equal(
    readinessVerdict([row("warn")], { provisioning: false }),
    "degraded",
  );
  assert.equal(
    readinessVerdict([row("info"), row("pass")], { provisioning: false }),
    "ready",
  );
});

test("a supported build method NEVER claims the tool is installed on the host", () => {
  const r = classifyServerReadiness(probe());
  const passes = r.checks.filter(
    (c) => c.group === "build" && c.severity === "pass",
  );
  assert.equal(passes.length, BUILD_METHODS.length);
  for (const c of passes) {
    assert.ok(
      c.detail.startsWith("The agent supports "),
      `a build row must say what the flag PROVES: ${c.detail}`,
    );
    const claimed = c.detail.replace(
      /nothing is installed on the server/gi,
      "",
    );
    assert.ok(
      !/\binstalled on (the|this) host\b/i.test(claimed),
      `a Hello flag is not proof of an installed binary: ${c.detail}`,
    );
  }
});

test("a `ready` report with skipped rows NEVER claims 'every check passed'", () => {
  const ports = classifyServerReadiness(
    probe({
      port80: { kind: "unsupported" },
      port443: { kind: "unsupported" },
    }),
  );
  assert.equal(ports.verdict, "ready");
  assert.ok(!/every check passed/.test(ports.summary), ports.summary);
  assert.match(ports.summary, /2 could not be checked\.$/);

  const blind = classifyServerReadiness(
    probe({
      hello: hello({ capabilities: [] }),
      port80: { kind: "unsupported" },
      port443: { kind: "unsupported" },
    }),
  );
  assert.equal(blind.verdict, "ready");
  assert.ok(!/every check passed/.test(blind.summary), blind.summary);

  assert.equal(
    classifyServerReadiness(probe()).summary,
    "Ready to deploy - every check passed.",
  );
});

test("the Traefik row states what it OBSERVED, and never promises routing works", () => {
  const detail = byId(
    classifyServerReadiness(probe()),
    "routing.traefik",
  ).detail;
  assert.ok(
    !/\bso apps\b/i.test(detail),
    `promised a routing outcome: ${detail}`,
  );
  assert.match(detail, /cannot verify/i);
});

test("a `pass` row never carries a hint - there is nothing to do about good news", () => {
  const reports = [
    classifyServerReadiness(probe()),
    classifyServerReadiness(probe({ hello: hello({ traefikRunning: false }) })),
    classifyServerReadiness(probe({ hello: hello({ capabilities: [] }) })),
    classifyServerReadiness(probe({ server: srv({ agent: undefined }) })),
  ];
  for (const r of reports)
    for (const c of r.checks.filter((c) => c.severity === "pass"))
      assert.equal(c.hint, undefined, `a pass row carried a hint: ${c.id}`);
});
