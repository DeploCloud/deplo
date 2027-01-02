import "server-only";

import {
  composeLimitIssue,
  servicesOf,
} from "../../deploy/compose-lint/document";
import { deploImageClaim, serviceDeploImage } from "../../deploy/deplo-image";
import { swappableEnvFile } from "../../deploy/build/source-compose";
import { composeReplicasConflicts } from "../../deploy/replicas";
import { composePublishesPorts } from "../../deploy/compose-lint/host-ports";
import { bindServicePorts } from "../../deploy/compose-stack/port-binding";
import { isOriginProfile } from "../origin/profile";
import {
  addressesOfApp,
  heldOn,
  portsNeedAddress,
  usableBy,
  type BindingApp,
} from "../ip-pool/binding";
import {
  composeHostReach,
  composeUsesExternalMerge,
  FOREIGN_NETWORK,
  FOREIGN_VOLUME,
  HOST_BIND,
  HOST_BUILD,
} from "../../deploy/compose-lint/host-privileges";
import {
  composeClaimsReservedName,
  composeInterpolatedHostname,
} from "../../deploy/compose-lint/networks";
import {
  isInstanceAdmin,
  requireExposePorts,
  requireMountHostVolumes,
} from "../../membership";
import { assertCloneTargetSafe } from "../../git/clone-url";
import { listGithubInstallations } from "../git/github";
import { gitConnectionHostInTeam, urlHost } from "../git/connections";
import type { DeploySource } from "../../types/app";
import type { GitRepo } from "../../types/build";
import {
  translateError,
  userError,
  type ErrorKey,
} from "../../i18n/user-error";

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
    throw userError("apps.source.imageRef");
  const claim =
    source === "docker-image" && dockerImage
      ? deploImageClaim(dockerImage)
      : null;
  if (claim)
    throw userError(
      claim === "deplo"
        ? "apps.image.deploNamespace"
        : "apps.image.deploVariable",
      { image: dockerImage! },
    );
}

// The rest of composeHostReach is compose keys, the same word in every language.
const REACH_NAMES: Record<string, ErrorKey> = {
  [HOST_BIND]: "access.hostFolders.folder",
  [FOREIGN_VOLUME]: "access.hostFolders.volume",
  [HOST_BUILD]: "access.hostFolders.build",
  [FOREIGN_NETWORK]: "access.hostFolders.network",
};

export async function assertComposeSavable(
  compose: string | null | undefined,
  /** The App and the server it runs on, or will: whose addresses its ports may name. */
  on?: BindingApp,
): Promise<string[]> {
  if (compose != null && composeReplicasConflicts(compose).length > 0)
    throw userError("apps.replicas.keepsData");
  if (compose != null && composePublishesPorts(compose))
    await assertComposePortsSavable(compose, on);
  const limit = compose != null ? composeLimitIssue(compose) : null;
  if (limit) throw userError(`deploy.compose.${limit}`);
  // composeHostReach is EVERY way out of the container, not only a bind mount, and all of it is one grant.
  const reach = compose != null ? composeHostReach(compose) : [];
  if (reach.length > 0)
    await requireMountHostVolumes((locale) =>
      reach
        .map((r) =>
          REACH_NAMES[r] ? translateError(locale, REACH_NAMES[r]) : r,
        )
        .join(", "),
    );
  if (compose != null) {
    const merge = composeUsesExternalMerge(compose);
    if (merge) throw userError("apps.compose.externalMerge", { key: merge });
    const claimed = composeClaimsReservedName(compose);
    if (claimed)
      throw userError("apps.compose.reservedName", { name: claimed });
    const filled = composeInterpolatedHostname(compose);
    if (filled)
      throw userError("apps.compose.hostnameFromVariable", { service: filled });
    const swap = swappableEnvFile(servicesOf(compose) ?? {});
    if (swap) throw userError("apps.compose.swappableEnvFile", { ...swap });
    const named = serviceDeploImage(servicesOf(compose) ?? {});
    if (named)
      throw userError(
        named.claim === "deplo"
          ? "apps.compose.deploNamespace"
          : "apps.compose.deploVariable",
        { service: named.service, image: named.image },
      );
  }
  return reach;
}

async function assertComposePortsSavable(
  compose: string,
  on: BindingApp | undefined,
): Promise<void> {
  const hasOrigin = await isOriginProfile();
  // Elsewhere the ports are read below: one on the server itself needs no address.
  await requireExposePorts(hasOrigin ? on : undefined);
  const held = on ? await heldOn(on.serverId) : [];
  const owned = on ? usableBy(held, on).map((h) => h.address) : [];
  const required = on ? await portsNeedAddress(on) : hasOrigin;
  if (!required && owned.length === 0) return;
  const address = (on && addressesOfApp(held, on)[0]) ?? null;
  const binding = { address, owned, required, keepLoopback: !hasOrigin };
  for (const [name, svc] of Object.entries(servicesOf(compose) ?? {}))
    bindServicePorts(name, (svc as { ports?: unknown } | null)?.ports, binding);
}

// Saved without one, the App only fails at its first deploy.
export function assertRootDirectory(dir: string | null | undefined): void {
  if (dir && dir.split("/").includes(".."))
    throw userError("apps.source.rootOutsideRepo");
}

export function assertGitRepo(
  source: DeploySource,
  repo: GitRepo | null | undefined,
): void {
  if ((source === "github" || source === "git") && !repo?.url?.trim())
    throw userError("apps.source.repoMissing");
}

export function assertComposeGiven(
  source: DeploySource,
  compose: string | null | undefined,
): void {
  if (source === "compose" && !compose?.trim())
    throw userError("apps.source.composeMissing");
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
