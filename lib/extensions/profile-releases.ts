import "server-only";

import { compareSemver } from "@deplocloud/sdk/manifest";
import { LIMITS } from "@deplocloud/sdk/package";

import { readDeploGithub, type DeploRead } from "../data/updates/deplo-github";
import { RAW, githubRequest } from "../github/limit";

const REPO = "DeploCloud/extension-hosting";
const PACKAGE = "hosting.depx";
const TAG = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const DOWNLOAD_MS = 60_000;

/** GitHub, or the way to it, did not answer: nothing is wrong with the extension. */
export class ReleasesUnreachable extends Error {}

const unreachable = (e: unknown) =>
  new ReleasesUnreachable(
    `its releases could not be read: ${e instanceof Error ? e.message : String(e)}`,
  );

interface PublishedVersion {
  version: string;
  prerelease: boolean;
}

function asVersions(json: unknown): PublishedVersion[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((r) => {
    const version = TAG.exec(String(r?.tag_name))?.[1];
    const assets: unknown[] = Array.isArray(r?.assets) ? r.assets : [];
    const packed = assets.some(
      (a) => (a as { name?: unknown } | null)?.name === PACKAGE,
    );
    return version && packed && r.draft !== true
      ? [{ version, prerelease: r.prerelease === true }]
      : [];
  });
}

/** The versions of the hosting extension that come with a package, newest first. */
export async function publishedVersions(
  read: DeploRead,
  prereleases: boolean,
): Promise<string[]> {
  const answer = await readDeploGithub(
    `https://api.github.com/repos/${REPO}/releases?per_page=30`,
    read,
    { shrink: asVersions },
  ).catch((e) => {
    throw unreachable(e);
  });
  // An old list still serves automatic work; someone who asked to check now is told.
  if (answer.stale && read.priority === "person")
    throw unreachable(answer.stale);
  return (answer.json ?? [])
    .filter((v) => prereleases || !v.prerelease)
    .map((v) => v.version)
    .sort((a, b) => compareSemver(b, a));
}

/** The package of one version, as published: whoever installs it checks its signature. */
export async function downloadVersion(version: string): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const res = await githubRequest(
      `https://github.com/${REPO}/releases/download/v${version}/${PACKAGE}`,
      {
        bucket: RAW,
        cache: "no-store",
        signal: AbortSignal.timeout(DOWNLOAD_MS),
      },
    );
    if (!res.ok || !res.body) throw new Error(`GitHub returned ${res.status}`);
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > LIMITS.archive) break;
      chunks.push(chunk);
    }
  } catch (e) {
    throw unreachable(e);
  }
  if (size > LIMITS.archive)
    throw new Error(`the package of ${version} is too large`);
  return new Uint8Array(Buffer.concat(chunks));
}
