import "server-only";

import { AGENT_VERSION } from "../version";

import { githubRequest, RAW } from "../github/limit";
import { publicBaseUrl } from "../public-url";

export const AGENT_REPO = "DeploCloud/deplo-agent";

type Arch = "amd64" | "arm64";

export interface AgentRelease {
  version: string;
  binaries: Record<Arch, { url: string; sha256: string } | null>;
}

const USER_AGENT = "deplo-control-plane";

function parseChecksums(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (!m) continue;
    const base = m[2].split("/").pop()!.trim();
    out.set(base, m[1].toLowerCase());
  }
  return out;
}

type ReleaseCacheCell = { at: number; release: AgentRelease | null } | null;
const CELL = Symbol.for("deplo.agent.release.cache");
const FAILURE_TTL_MS = 30_000;

function cell(): { value: ReleaseCacheCell } {
  return ((globalThis as Record<symbol, unknown>)[CELL] ??= {
    value: null,
  }) as { value: ReleaseCacheCell };
}

function downloadBase(repo: string, tag: string): string {
  return `https://github.com/${repo}/releases/download/${tag}`;
}

// No api.github.com call: its 60 an hour per instance run out, and an exhausted budget 503'd /install-agent.sh.
export async function fetchPinnedRelease(
  version: string,
  repo: string = AGENT_REPO,
  binary: string = "deplo-agent",
): Promise<AgentRelease | null> {
  const base = downloadBase(repo, `v${version}`);
  let sums: Map<string, string>;
  try {
    const res = await githubRequest(`${base}/checksums.txt`, {
      bucket: RAW,
      headers: { "User-Agent": USER_AGENT },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    sums = parseChecksums(await res.text());
  } catch {
    return null;
  }
  const asset = (arch: Arch) => `${binary}-linux-${arch}`;
  const pick = (arch: Arch) => {
    const sha256 = sums.get(asset(arch));
    return sha256 ? { url: `${base}/${asset(arch)}`, sha256 } : null;
  };
  const binaries = { amd64: pick("amd64"), arm64: pick("arm64") };
  if (!binaries.amd64 && !binaries.arm64) return null;
  return { version, binaries };
}

/** The agent release this panel is pinned to (package.json `deplo.agent`). A published tag never changes, so a hit is kept for the process. */
export async function resolveAgentRelease(): Promise<AgentRelease | null> {
  const c = cell();
  if (c.value?.release) return c.value.release;
  if (c.value && Date.now() - c.value.at < FAILURE_TTL_MS) return null;
  const release = await fetchPinnedRelease(AGENT_VERSION);
  c.value = { at: Date.now(), release };
  return release;
}

export function __resetReleaseCacheForTests(): void {
  cell().value = null;
}

const SERVED = /^deplo-agent-linux-(amd64|arm64)$/;

/** Where one binary of a release this Deplo pins lives on GitHub, for the route that serves it; null for any other file. */
export async function pinnedBinaryUpstream(
  file: string,
): Promise<string | null> {
  const m = SERVED.exec(file);
  if (!m) return null;
  const release = await resolveAgentRelease();
  return release?.binaries[m[1] as Arch]?.url ?? null;
}

/**
 * The URLs a server downloads a pinned release from: Deplo's own address, which its link already reaches, so a server
 * that reaches GitHub slowly still updates in time (an agent answers SelfUpdate only once the binary is staged).
 * GitHub's when Deplo has no address an agent downloads from (https, or its own machine's loopback); the checksums are
 * the release's either way.
 */
export function servedByDeplo(
  binaries: Record<string, { url: string; sha256: string }>,
  binary: "deplo-agent",
  base: string | null = publicBaseUrl(),
): Record<string, { url: string; sha256: string }> {
  if (!base || !/^(https:|http:\/\/127\.0\.0\.1:)/.test(base)) return binaries;
  return Object.fromEntries(
    Object.entries(binaries).map(([arch, bin]) => [
      arch,
      {
        url: `${base}/api/agent/release/${binary}-linux-${arch}`,
        sha256: bin.sha256,
      },
    ]),
  );
}
