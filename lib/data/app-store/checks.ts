import "server-only";

import { randomBytes } from "node:crypto";

import { servicesOf } from "../../deploy/compose-lint/document";
import { servedIconTarget } from "../../apps/favicon-agent";
import { userError } from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";
import type {
  AgentConnection,
  AgentConsoleInstance,
} from "../../infra/agent-client/connection";
import {
  AgentUnreachableError,
  toAgentError,
} from "../../infra/agent-client/errors";
import type { StoreStep } from "../../templates/releases";
import type { App } from "../../types/app";
import { primaryDomainName } from "../domains/primary-domain";
import { routableRoutes } from "../domains/routes";
import type { Hold } from "./hold";
import { pause, timing } from "./timing";

export type StoreTarget = Pick<App, "id" | "slug" | "serverId">;

async function ask<T>(
  serverId: string,
  fn: (conn: AgentConnection) => Promise<T>,
): Promise<T> {
  const conn = await connectAgent(serverId);
  try {
    return await fn(conn);
  } finally {
    conn.close();
  }
}

const silent = (e: unknown) => toAgentError(e) instanceof AgentUnreachableError;

/** Asks again while the server is silent, for `patience` at most: a link that drops is no failed update. */
export async function patiently<T>(
  hold: Pick<Hold, "check">,
  fn: () => Promise<T>,
  patience = timing.silence,
): Promise<T> {
  for (const end = Date.now() + patience; ; await pause(timing.poll)) {
    hold.check();
    try {
      return await fn();
    } catch (e) {
      if (!silent(e) || Date.now() >= end) throw e;
    }
  }
}

const instancesOf = (app: StoreTarget) =>
  ask(app.serverId, (conn) => conn.listInstances(app.id, app.slug, ""));

const up = (i: AgentConsoleInstance) => i.running && i.state !== "restarting";

export async function runsNow(app: StoreTarget): Promise<boolean> {
  return (await instancesOf(app)).some(
    (i) => i.running || i.state === "restarting",
  );
}

interface Expected {
  name: string;
  /** Its own health check must pass; a container without one only has to run. */
  health: boolean;
  /** It may do its work and end. */
  mayEnd: boolean;
}

function expectedOf(compose: string | null): Expected[] {
  return Object.entries(servicesOf(compose) ?? {}).flatMap(([name, raw]) => {
    const s = (raw ?? {}) as {
      healthcheck?: { disable?: unknown; test?: unknown };
      restart?: unknown;
      profiles?: unknown[];
      deploy?: { replicas?: unknown };
    };
    if (s.profiles?.length || s.deploy?.replicas === 0) return [];
    const test = s.healthcheck?.test;
    const off =
      s.healthcheck?.disable === true ||
      test === "NONE" ||
      (Array.isArray(test) && test[0] === "NONE");
    return [
      {
        name,
        health: Boolean(s.healthcheck) && !off,
        mayEnd: !s.restart || s.restart === "no",
      },
    ];
  });
}

/** The first service that is not up, or null when all are. */
function notUp(
  expected: Expected[],
  instances: AgentConsoleInstance[],
): string | null {
  if (!instances.some(up)) return expected[0]?.name ?? "";
  for (const { name, health, mayEnd } of expected) {
    const mine = instances.filter((i) => i.service === name);
    const fine = (i: AgentConsoleInstance) =>
      up(i)
        ? i.health === "healthy" || (!i.health && !health)
        : mayEnd && i.state === "exited";
    if (mine.length === 0 || !mine.every(fine)) return name;
  }
  return null;
}

// Restarting this often is a crash, not a wait for its database.
const CRASHES = 5;

/** Waits until every service runs and its health check passes, then that nothing changes for `stable`. */
export async function waitUntilUp(
  hold: Hold,
  app: StoreTarget,
  compose: string | null,
  { stable = 0, within = timing.healthy } = {},
): Promise<void> {
  const expected = expectedOf(compose);
  const end = Date.now() + within;
  const restarts = new Map<string, number>();
  let since: number | null = null;
  let seen = "";
  for (;;) {
    const instances = await patiently(hold, () => instancesOf(app));
    const failing = notUp(expected, instances);
    const now = instances
      .map((i) => `${i.name}:${i.restartCount}:${i.startedAtUnix}`)
      .sort()
      .join();
    if (failing !== null) since = null;
    else if (since === null || now !== seen) since = Date.now();
    seen = now;
    if (since !== null && Date.now() - since >= stable) return;
    for (const i of instances)
      if (!restarts.has(i.name)) restarts.set(i.name, i.restartCount);
    const crashing = instances.find(
      (i) => i.restartCount - restarts.get(i.name)! >= CRASHES,
    );
    if (crashing || Date.now() >= end)
      throw userError("apps.store.notUp", {
        part: crashing?.service || failing || expected[0]?.name || app.slug,
      });
    await pause(timing.poll);
  }
}

/** Whether the App answers a visitor, asked at the port its address goes to; null when nobody can tell. */
async function answers(app: App): Promise<boolean | null> {
  const [routes, host] = await Promise.all([
    routableRoutes(app.id),
    primaryDomainName(app.id),
  ]);
  if (routes.length === 0) return null;
  const target = servedIconTarget(app, routes, host);
  if (!target) return null;
  const path = target.basePath
    ? `${target.basePath.replace(/\/+$/, "")}/`
    : "/";
  return ask(app.serverId, async (conn) => {
    if (!(await conn.hello()).capabilities?.includes("http-probe")) return null;
    return conn
      .probeHttp({ ...target, path, maxBytes: 1024 })
      .then((r) => r.status > 0 && r.status < 500)
      .catch(() => false);
  });
}

export async function answersNow(app: App): Promise<boolean> {
  return (await answers(app).catch(() => null)) === true;
}

/** For an App that answered before its update: it has to again. */
export async function waitUntilAnswers(hold: Hold, app: App): Promise<void> {
  for (const end = Date.now() + timing.answer; ; await pause(timing.poll)) {
    if ((await patiently(hold, () => answers(app))) !== false) return;
    if (Date.now() >= end) throw userError("apps.store.noAnswer");
  }
}

const quoted = (command: string) => `'${command.replaceAll("'", `'\\''`)}'`;
const OUTPUT_KEPT = 500;

/** Runs the release's own steps, each in its service's container, one after the other. */
export async function runSteps(
  hold: Hold,
  app: StoreTarget,
  steps: StoreStep[],
  renames: ReadonlyMap<string, string>,
): Promise<void> {
  for (const step of steps) {
    const service = renames.get(step.service.toLowerCase()) ?? step.service;
    const container = (await patiently(hold, () => instancesOf(app))).find(
      (i) => i.service === service && up(i),
    );
    if (!container) throw userError("apps.store.notUp", { part: service });
    await runStep(hold, app, step, container);
  }
}

async function runStep(
  hold: Hold,
  app: StoreTarget,
  step: StoreStep,
  container: AgentConsoleInstance,
): Promise<void> {
  const jobId = randomBytes(12).toString("hex");
  const failed = (said: string) =>
    userError("apps.store.stepFailed", {
      part: container.service,
      error: said.trim().slice(-OUTPUT_KEPT) || "no output",
    });
  await ask(app.serverId, (conn) =>
    conn.startJob({
      projectId: app.id,
      container: container.name,
      image: container.image,
      shell: "sh",
      command: `exec sh -lc ${quoted(step.command)}`,
      timeoutSeconds: step.timeoutSeconds,
      workdir: "",
      user: "",
      env: [],
      jobId,
    }),
  ).catch((e) => {
    // No answer is not a refusal: it may run, and is followed by the name it was given.
    if (!silent(e)) throw e;
  });
  // The server stops it at its time limit; past that and a margin, nobody will say how it ended.
  const end = Date.now() + step.timeoutSeconds * 1000 + timing.silence;
  for (;;) {
    await pause(timing.poll);
    const job = await patiently(hold, () =>
      ask(app.serverId, (conn) => conn.pollJob(jobId)),
    );
    if (!job.found) throw failed("the server lost track of it");
    if (!job.running) {
      if (job.exitCode === 0 && !job.timedOut) return;
      throw failed(
        job.timedOut
          ? `it was still running after ${step.timeoutSeconds} seconds`
          : job.stderr.trim() || job.stdout,
      );
    }
    if (Date.now() >= end) {
      await ask(app.serverId, (conn) => conn.killJob(jobId)).catch(() => {});
      throw failed(`it was still running after ${step.timeoutSeconds} seconds`);
    }
  }
}
