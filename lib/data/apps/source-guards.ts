import "server-only";

import {
  assertComposeWithinLimits,
  servicesOf,
} from "../../deploy/compose-lint/document";
import {
  deploImageClaim,
  deploImageMessage,
  serviceDeploImage,
} from "../../deploy/deplo-image";
import {
  REPLICAS_DATA_MESSAGE,
  composeReplicasConflicts,
} from "../../deploy/replicas";
import { composePublishesPorts } from "../../deploy/compose-lint/host-ports";
import {
  composeHostReach,
  composeUsesExternalMerge,
  externalMergeMessage,
} from "../../deploy/compose-lint/host-privileges";
import {
  composeClaimsReservedName,
  composeInterpolatedHostname,
  interpolatedHostnameMessage,
  reservedNameMessage,
} from "../../deploy/compose-lint/networks";
import {
  isInstanceAdmin,
  requireExposePorts,
  requireMountHostVolumes,
} from "../../membership";
import { assertCloneTargetSafe } from "../../git/clone-url";
import { listGithubInstallations } from "../github";
import { gitConnectionHostInTeam, urlHost } from "../git-connections";
import type { DeploySource } from "../../types/app";
import type { GitRepo } from "../../types/build";

export const ON_IMPORT_SOURCE =
  "That server is a migration source - it only exists to import from another platform.";

// The ref rides into the compose image: scalar unquoted, so a YAML metacharacter could inject compose keys.
const IMAGE_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._\-/:@]*$/;

export function assertImageRef(
  source: DeploySource,
  dockerImage: string | null | undefined,
): void {
  if (
    source === "docker-image" &&
    dockerImage &&
    !IMAGE_REF_RE.test(dockerImage)
  )
    throw new Error(
      "Enter a valid image reference (e.g. nginx:1.27 or ghcr.io/org/app@sha256:…).",
    );
  const claim =
    source === "docker-image" && dockerImage
      ? deploImageClaim(dockerImage)
      : null;
  if (claim) throw new Error(deploImageMessage(dockerImage!, claim));
}

export async function assertComposeSavable(
  compose: string | null | undefined,
): Promise<string[]> {
  if (compose != null && composeReplicasConflicts(compose).length > 0)
    throw new Error(REPLICAS_DATA_MESSAGE);
  if (compose != null && composePublishesPorts(compose)) {
    await requireExposePorts();
  }
  if (compose != null) assertComposeWithinLimits(compose);
  // composeHostReach is EVERY way out of the container, not only a bind mount, and all of it is one grant.
  const reach = compose != null ? composeHostReach(compose) : [];
  if (reach.length > 0) await requireMountHostVolumes(reach.join(", "));
  if (compose != null) {
    const merge = composeUsesExternalMerge(compose);
    if (merge) throw new Error(externalMergeMessage(merge));
    const claimed = composeClaimsReservedName(compose);
    if (claimed) throw new Error(reservedNameMessage(claimed));
    const filled = composeInterpolatedHostname(compose);
    if (filled) throw new Error(interpolatedHostnameMessage(filled));
    const named = serviceDeploImage(servicesOf(compose) ?? {});
    if (named)
      throw new Error(
        deploImageMessage(
          named.image,
          named.claim,
          `Service \`${named.service}\``,
        ),
      );
  }
  return reach;
}

// Saved without one, the App only fails at its first deploy.
export function assertGitRepo(
  source: DeploySource,
  repo: GitRepo | null | undefined,
): void {
  if ((source === "github" || source === "git") && !repo?.url?.trim())
    throw new Error("Choose the repository this App deploys from.");
}

export function assertComposeGiven(
  source: DeploySource,
  compose: string | null | undefined,
): void {
  if (source === "compose" && !compose?.trim())
    throw new Error("Paste the compose file this App runs.");
}

// Drops a credential from another team rather than cloning a private repo with it.
export async function scopeRepoCredentials(
  repo: GitRepo | null,
  teamId: string,
): Promise<GitRepo | null> {
  if (!repo) return null;
  const out: GitRepo = { ...repo };
  if (out.installationId) {
    const mine = await listGithubInstallations();
    // GitHub's own installation number names it too: list_git_sources shows both.
    out.installationId =
      mine.find(
        (i) =>
          i.id === out.installationId ||
          String(i.installationId) === out.installationId,
      )?.id ?? null;
  }
  const connHost = out.connectionId
    ? await gitConnectionHostInTeam(out.connectionId, teamId)
    : null;
  if (!connHost) out.connectionId = null;
  // Only the connection's own host was vetted (private only by an admin); any other address is checked.
  if (!connHost || urlHost(out.url) !== connHost)
    await assertCloneTargetSafe(out.url, {
      allowPrivate: await isInstanceAdmin(),
    });
  return out;
}
