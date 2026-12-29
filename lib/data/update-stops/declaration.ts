import "server-only";

import { bareVersion, DEPLO_REPO, versionTag } from "../../version";
import {
  PAGE_READ,
  readDeploGithub,
  readReleasesFile,
  type DeploRead,
} from "../updates/deplo-github";

/** What a release declares in the `deplo` block of its package.json, beside its agent pin. */
interface ReleaseDeclaration {
  /** package.json's own version: what a commit installs as. */
  version: string | null;
  agentMin: string | null;
  updateStop: boolean;
  requiresStop: string | null;
  /** The oldest version without a known security flaw: below it, Deplo asks for the update. */
  securityFloor: string | null;
  /** Why this release never installs itself: a step the admin has to read first. */
  manualUpdate: string | null;
  /** The extension API versions it speaks; null for a release that does not say. */
  extensionApis: string[] | null;
}

/** Read off the release list deplo.build serves, or the release's tag. Null when it could not be read. */
export async function readReleaseDeclaration(
  version: string,
  read: DeploRead = PAGE_READ,
): Promise<ReleaseDeclaration | null> {
  const tag = versionTag(version);
  const listed = (await readReleasesFile(read))?.releases.find(
    (r) => r.tag_name === tag,
  );
  if (listed?.package) return declarationOf(listed.package);
  return readDeclarationAt(tag, read);
}

/** The same, off a tag or a commit, neither of which changes. */
export async function readDeclarationAt(
  ref: string,
  read: DeploRead = PAGE_READ,
): Promise<ReleaseDeclaration | null> {
  try {
    const answer = await readDeploGithub(
      `https://raw.githubusercontent.com/${DEPLO_REPO}/${ref}/package.json`,
      read,
      {
        immutable: true,
        shrink: (j) => {
          const o = j as { version?: unknown; deplo?: unknown } | null;
          return { version: o?.version, deplo: o?.deplo };
        },
      },
    );
    return answer.status === 200 ? declarationOf(answer.json) : null;
  } catch {
    return null;
  }
}

function declarationOf(pkg: unknown): ReleaseDeclaration | null {
  try {
    const json = pkg as {
      version?: unknown;
      deplo?: Record<string, unknown>;
    } | null;
    const block = json?.deplo ?? {};
    const stop =
      typeof block.requiresStop === "string"
        ? bareVersion(block.requiresStop)
        : "";
    const floor =
      typeof block.securityFloor === "string"
        ? bareVersion(block.securityFloor)
        : "";
    const manual =
      typeof block.manualUpdate === "string"
        ? block.manualUpdate.trim().slice(0, 300)
        : "";
    return {
      version:
        typeof json?.version === "string" ? bareVersion(json.version) : null,
      agentMin: typeof block.agentMin === "string" ? block.agentMin : null,
      updateStop: block.updateStop === true,
      requiresStop: stop || null,
      securityFloor: floor || null,
      manualUpdate: manual || null,
      extensionApis: Array.isArray(block.extensionApis)
        ? block.extensionApis.filter((v): v is string => typeof v === "string")
        : null,
    };
  } catch {
    return null;
  }
}
