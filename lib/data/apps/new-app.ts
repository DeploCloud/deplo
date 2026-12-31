import { currentExtension } from "../../auth/request-context";
import "server-only";

import { newId, nowIso } from "../../ids";
import { extensionAlone } from "../../membership";
import { isReservedSharedName } from "../../deploy/compose-lint/reserved-names";
import { NETWORK_SLUG } from "../../deploy/network";
import { KEY_RE, noteInput } from "../../env-file";
import { stackName } from "../../deploy/deploy-key";
import { appSlugTaken, hostNameClaims } from "../host-name-claims";
import {
  composeUpArgsIssue,
  parseComposeUpArgs,
} from "../../deploy/compose-args";
import { encryptSecret } from "../../crypto";
import type { EnvEntryType } from "../../deploy/env-resolve";
import { imageExposedPort } from "../../registry/client";
import { buildConfigFor } from "../../frameworks";
import type { DeploySource } from "../../types/app";
import type { BuildConfig, GitRepo } from "../../types/build";
import type { EnvTarget, EnvVar } from "../../types/env";
import {
  isHostnameClaim,
  normalizePreferredHost,
} from "../domains/hostname-claim";
import { userError } from "../../i18n/user-error";
import { generatedDomainZone } from "../instance-settings/generated-zone";

const APP_NAME_MAX = 60;

export function cleanAppName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw userError("apps.name.required");
  if (trimmed.length > APP_NAME_MAX)
    throw userError("apps.name.tooLong", { max: APP_NAME_MAX });
  return trimmed;
}

const MAX_MOUNT_BYTES = 1024 * 1024;

function cleanMountPath(raw: string): string {
  const rel = raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+/, "")
    .replace(/^(\.\/)+/, "")
    .replace(/\/$/, "");
  if (!rel || rel === ".") throw userError("apps.configFile.pathMissing");
  if (rel.split("/").some((seg) => seg === ".."))
    throw userError("apps.configFile.outsideFiles", { path: raw });
  if (/[\u0000-\u001f:$]/.test(rel))
    throw userError("apps.configFile.badCharacter", { path: raw });
  if (rel === ".env") throw userError("apps.files.envFile");
  return rel;
}

export function cleanMounts(
  mounts: { filePath: string; content: string }[],
): { filePath: string; content: string }[] {
  return mounts.map((m) => {
    if (Buffer.byteLength(m.content ?? "", "utf8") > MAX_MOUNT_BYTES)
      throw userError("apps.configFile.tooLarge", { path: m.filePath });
    return { ...m, filePath: cleanMountPath(m.filePath) };
  });
}

export interface CreateAppInput {
  name: string;
  source: DeploySource;
  repo: GitRepo | null;
  dockerImage?: string | null;
  logo?: string | null;
  logoFromTemplate?: boolean;
  compose?: string | null;
  /** An App Store release: its own compose is used, whatever `compose` says, and Deplo keeps the App updated. */
  store?: { templateSlug: string; variantSlug: string; release: number } | null;
  env?: {
    key: string;
    value: string;
    type?: EnvEntryType;
    targets?: EnvTarget[];
    note?: string | null;
  }[];
  serverId?: string;
  buildServerId?: string | null;
  build?: Partial<BuildConfig>;
  autoDeploy?: boolean;
  composeService?: string | null;
  composePort?: number | null;
  extraDomains?:
    | { service: string; port: number; host: string; path?: string | null }[]
    | null;
  autoDomain?: string | null;
  autoDomainPath?: string | null;
  noAutoDomain?: boolean;
  mounts?: { filePath: string; content: string }[] | null;
  renameClashes?: boolean;
  composeUpArgs?: string | null;
  sharedVarIds?: string[] | null;
  folderId?: string | null;
  projectId?: string | null;
  environmentId?: string | null;
  deploy?: boolean;
  // A copy of an app still running elsewhere leaves its push webhook to the original.
  noWebhook?: boolean;
}

export async function imagePortFor(
  input: Pick<CreateAppInput, "source" | "dockerImage" | "build">,
): Promise<number | null> {
  const image = input.dockerImage?.trim();
  if (input.source !== "docker-image" || !image || input.build?.port)
    return null;
  return await imageExposedPort(image).catch(() => null);
}

// A new app that builds and names no method lets Deplo pick it on every deploy.
export function newAppBuild(
  input: Pick<CreateAppInput, "source" | "build">,
  imagePort: number | null,
): BuildConfig {
  const build = buildConfigFor(
    imagePort ? { ...input.build, port: imagePort } : input.build,
  );
  const builds = ["github", "git", "upload"].includes(input.source);
  const named =
    input.build?.buildMethod != null || input.build?.methodAuto != null;
  return builds && !named ? { ...build, methodAuto: true } : build;
}

export async function claimsAHostname(
  input: Pick<CreateAppInput, "autoDomain" | "extraDomains">,
): Promise<boolean> {
  // What the hosting engine creates is named in the provider's own zone: generated, so nobody's claim.
  const zone = extensionAlone()?.badge.instancePermission
    ? await generatedDomainZone()
    : null;
  return [
    input.autoDomain,
    ...(input.extraDomains ?? []).map((e) => e.host),
  ].some(
    (host) =>
      isHostnameClaim(host) &&
      !(zone && normalizePreferredHost(host).endsWith(`.${zone}`)),
  );
}

// Each call gives the next free one, the plain name first.
export async function freeSlugs(name: string): Promise<() => string> {
  const slugBase = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(NETWORK_SLUG, "app-$&");

  // A pending teardown, a database's stack or another app's volume under the slug keeps it taken,
  // or the new app adopts their data on the host.
  const claims = await hostNameClaims();
  const slugRoot = slugBase || `project-${newId("").slice(1, 6)}`;

  const taken = (s: string): boolean =>
    appSlugTaken(s, claims) || isReservedSharedName(stackName(s));
  let i = 0;
  const next = (): string => (i++ === 0 ? slugRoot : `${slugRoot}-${i - 1}`);
  return () => {
    let slug = next();
    while (taken(slug)) slug = next();
    return slug;
  };
}

export function cleanComposeUpArgs(
  raw: string | null | undefined,
): string | null {
  const args = raw?.trim();
  if (!args) return null;
  const issue = composeUpArgsIssue(args);
  if (issue) throw userError(`apps.composeArgs.${issue.id}`, issue);
  return parseComposeUpArgs(args).join(" ");
}

export function newEnvVars(
  env: CreateAppInput["env"],
  appId: string,
  userId: string | null,
): EnvVar[] {
  const now = nowIso();
  // A name given twice keeps its last value, as a pasted .env does.
  const givenEnv = new Map((env ?? []).map((e) => [e.key.trim(), e]));
  return [...givenEnv.values()]
    .filter((e) => e.key.trim())
    .map((e) => {
      const key = e.key.trim();
      if (!KEY_RE.test(key))
        throw userError("apps.variableNameInvalid", { key });
      return {
        id: newId("env"),
        appId,
        key,
        valueEnc: encryptSecret(e.value),
        targets: e.targets?.length
          ? e.targets
          : (["production", "preview"] as EnvTarget[]),
        type: e.type ?? ("plain" as const),
        note: noteInput(e.note),
        databaseId: null,
        databaseUnlinked: false,
        createdByUserId: userId,
        createdByExtension: currentExtension(),
        updatedByUserId: userId,
        updatedByExtension: currentExtension(),
        createdAt: now,
        updatedAt: now,
      } satisfies EnvVar;
    });
}
