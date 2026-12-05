import "server-only";

import { bareVersion, DEPLO_REPO, versionTag } from "../../version";
import { PAGE_READ, readDeploGithub, type DeploRead } from "../deplo-github";

/** What a release declares in the `deplo` block of its package.json, beside its agent pin. */
export interface ReleaseDeclaration {
  /** package.json's own version: what a commit installs as. */
  version: string | null;
  agentMin: string | null;
  updateStop: boolean;
  requiresStop: string | null;
  /** The oldest version without a known security flaw: below it, Deplo asks for the update. */
  securityFloor: string | null;
  /** Why this release never installs itself: a step the admin has to read first. */
  manualUpdate: string | null;
}

/** Read off the release's tag without the API budget. Null when it could not be read. */
export async function readReleaseDeclaration(
  version: string,
  read: DeploRead = PAGE_READ,
): Promise<ReleaseDeclaration | null> {
  return readDeclarationAt(versionTag(version), read);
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
    if (answer.status !== 200) return null;
    const json = answer.json as {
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
    };
  } catch {
    return null;
  }
}
