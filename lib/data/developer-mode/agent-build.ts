import "server-only";

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import {
  access,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import {
  AGENT_REPO,
  resolveAgentRelease,
  type AgentRelease,
} from "../../agent/release";
import { dataDir } from "../../data-dir";
import { publicBaseUrl } from "../../public-url";
import { AGENT_VERSION, DEPLO_DEV_BUILD } from "../../version";
import { recordActivity } from "../activity";
import { listDevBuilds } from "./builds";
import { githubRequest, RAW } from "../../github/limit";
import { developerMode } from "./settings";
import { activityText } from "../../i18n/activity-text";

const run = promisify(execFile);
const GO = "/usr/local/go/bin/go";
const ARCHES = ["amd64", "arm64"] as const;
type Arch = (typeof ARCHES)[number];
const RETRY_MS = 15 * 60_000;
const SERVED = /^deplo-agent-linux-(amd64|arm64)$/;
const GO_BUILD_MEMORY = 1 << 30;
const SHORT_OF_MEMORY = "this server is short of free memory right now";

/** A build of one commit: `git describe` form, which every agent and Deplo rank equal to the pin. */
export function devAgentVersion(sha: string): string {
  return `${AGENT_VERSION}-0-g${sha.slice(0, 7)}`;
}

type DevAgentState = {
  devBuild: boolean;
  pending: Promise<void> | null;
  built: { sha: string; release: AgentRelease | null } | null;
};
// One build per process: boot, pages and routes each load their own copy of this module.
const STATE = Symbol.for("deplo.developer-mode.agent-build");
const state = ((globalThis as Record<symbol, unknown>)[STATE] ??= {
  devBuild: DEPLO_DEV_BUILD,
  pending: null,
  built: null,
}) as DevAgentState;

export function __resetDevAgentForTest(devBuild = DEPLO_DEV_BUILD): void {
  state.devBuild = devBuild;
  state.pending = null;
  state.built = null;
}

const agentDir = () => path.join(dataDir(), "agent-dev");

/**
 * The server agent of developer mode's branch, built once per boot from its newest commit whose lint and tests passed.
 * Null while it builds; the pin when the branch is not in the agent's repository or developer mode is off.
 */
export async function fleetAgentRelease(): Promise<AgentRelease | null> {
  if (!state.devBuild) return resolveAgentRelease();
  const mode = await developerMode();
  if (!mode.enabled) return resolveAgentRelease();
  state.pending ??= buildNewest(mode.branch).catch(async (e: unknown) => {
    const why = e instanceof Error ? e.message : String(e);
    console.error(`[deplo] could not build the server agent: ${why}`);
    // It tries again in 15 minutes: a busy server would fill the Activity with this.
    if (why !== SHORT_OF_MEMORY)
      await recordActivity(
        "server",
        activityText("servers.agentBuildFailed", {
          branch: mode.branch,
          error: why,
        }),
        "Deplo",
      ).catch(() => {});
    setTimeout(() => (state.pending = null), RETRY_MS).unref?.();
  });
  if (!state.built) return null;
  return state.built.release ?? resolveAgentRelease();
}

/** The version every server should end on; null while a build of developer mode does not know it yet. */
export function fleetAgentTarget(): string | null {
  if (!state.devBuild) return AGENT_VERSION;
  return state.built && (state.built.release?.version ?? AGENT_VERSION);
}

/** The version the fleet should run, as `fleetAgentRelease` decides it; the pin until a build is ready. */
export async function fleetAgentVersion(): Promise<string> {
  return (await fleetAgentRelease())?.version ?? AGENT_VERSION;
}

/** Where a binary of the agent this Deplo built lives, for the route servers download it from. */
export function devAgentFile(file: string): string | null {
  if (!state.built?.release || !SERVED.test(file)) return null;
  return path.join(agentDir(), devAgentVersion(state.built.sha), file);
}

async function buildNewest(branch: string): Promise<void> {
  const listed = await listDevBuilds(
    branch,
    { maxAgeMs: 5 * 60_000, priority: "background" },
    AGENT_REPO,
  );
  if ("error" in listed) throw new Error(listed.error);
  const newest = listed.builds[0];
  // Not in the agent's repository: only the panel follows the branch.
  if (!newest) {
    state.built = { sha: "", release: null };
    return;
  }
  const base = publicBaseUrl();
  if (!base?.startsWith("https://"))
    throw new Error(
      "servers download a server agent Deplo built only over https, and this Deplo has no https address",
    );
  // Keyed by version, not commit: a new pin must not reuse a binary stamped with the old one.
  const out = path.join(agentDir(), devAgentVersion(newest.sha));
  const sums =
    (await readFile(path.join(out, "checksums.json"), "utf8")
      .then((t) => JSON.parse(t) as Record<Arch, string>)
      .catch(() => null)) ?? (await build(newest.sha, out));
  state.built = {
    sha: newest.sha,
    release: {
      version: devAgentVersion(newest.sha),
      binaries: Object.fromEntries(
        ARCHES.map((a) => [
          a,
          {
            url: `${base}/api/agent/release/deplo-agent-linux-${a}`,
            sha256: sums[a],
          },
        ]),
      ) as AgentRelease["binaries"],
    },
  };
}

async function build(sha: string, out: string): Promise<Record<Arch, string>> {
  // The apps keep the same reserve a build of Deplo leaves them on the server agent.
  const reserve = Math.max(os.totalmem() / 10, 1 << 30);
  if (os.freemem() - reserve < GO_BUILD_MEMORY)
    throw new Error(SHORT_OF_MEMORY);
  await access(GO).catch(() => {
    throw new Error("this build of Deplo has no Go toolchain");
  });
  const dir = agentDir();
  // Only the build in use stays; the caches make the next one quick.
  for (const old of await readdir(dir).catch(() => []))
    if (old !== "cache") await rm(path.join(dir, old), { recursive: true });
  const src = path.join(out, "src");
  await mkdir(src, { recursive: true });
  const res = await githubRequest(
    `https://codeload.github.com/${AGENT_REPO}/tar.gz/${sha}`,
    {
      bucket: RAW,
      githubPriority: "background",
      signal: AbortSignal.timeout(120_000),
      cache: "no-store",
    },
  );
  if (!res.ok)
    throw new Error(
      `GitHub answered ${res.status} for commit ${sha.slice(0, 7)}`,
    );
  const tgz = path.join(out, "src.tar.gz");
  await writeFile(tgz, Buffer.from(await res.arrayBuffer()));
  await run("tar", ["-xzf", tgz, "-C", src, "--strip-components=1"]);

  const cache = path.join(dir, "cache");
  // Nothing of Deplo's own environment reaches the build.
  const env = {
    PATH: `/usr/local/go/bin:${process.env.PATH ?? "/usr/bin:/bin"}`,
    HOME: cache,
    GOPATH: path.join(cache, "path"),
    GOCACHE: path.join(cache, "build"),
    GOTOOLCHAIN: "auto",
    GOFLAGS: os.availableParallelism() <= 2 ? "-p=1" : "-p=2",
    GOMEMLIMIT: "1GiB",
    CGO_ENABLED: "0",
    GOOS: "linux",
  };
  const ldflags = `-s -w -X github.com/DeploCloud/deplo-agent/internal/server.AgentVersion=${devAgentVersion(sha)}`;
  const sums = {} as Record<Arch, string>;
  for (const arch of ARCHES) {
    const bin = path.join(out, `deplo-agent-linux-${arch}`);
    await run(GO, ["build", "-trimpath", "-ldflags", ldflags, "-o", bin, "."], {
      cwd: src,
      env: { ...env, GOARCH: arch } as unknown as NodeJS.ProcessEnv,
      timeout: 20 * 60_000,
      maxBuffer: 16 << 20,
    }).catch((e: { stderr?: string; message?: string }) => {
      const tail = (e.stderr ?? "").trim().split("\n").slice(-3).join(" ");
      throw new Error(`go build for ${arch} failed: ${tail || e.message}`);
    });
    sums[arch] = createHash("sha256")
      .update(await readFile(bin))
      .digest("hex");
  }
  await rm(src, { recursive: true });
  await rm(tgz);
  await writeFile(path.join(out, "checksums.json"), JSON.stringify(sums));
  return sums;
}
