import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { getDb } from "../db/client";
import { appBasicAuthUsers as basicAuthTable } from "../db/schema/control-plane/domains";
import { actorName } from "../auth/current-user";
import { currentExtension } from "../auth/request-context";
import { newId, nowIso } from "../ids";
import { recordActivity } from "./activity";
import { activityText } from "../i18n/activity-text";
import {
  encryptSecret,
  decryptSecret,
  htpasswdLine,
  tryDecryptSecret,
} from "../crypto";
import { assertPasswordNotPwned } from "../pwned-password";
import { assertPasswordPolicy } from "../auth/credential-rules";
import { appInTeam } from "./app-graph-load";
import { hasAppCapability, requireAppCapability } from "./node-access";
import { authorOf, loadUserIdentities } from "./user-identity";
import type { BasicAuthUser } from "../types/domain";
import type { VarAuthor } from "../types/identity";
import { userError } from "../i18n/user-error";

export interface BasicAuthUserDTO {
  id: string;
  appId: string;
  username: string;
  createdBy: VarAuthor | null;
  updatedBy: VarAuthor | null;
  imported: boolean;
  createdAt: string;
  updatedAt: string;
}

const USERNAME_RE = /^[^\s:,"`]+$/;

function toDTO(
  u: BasicAuthUser,
  authors: Map<string, VarAuthor> = new Map(),
): BasicAuthUserDTO {
  return {
    id: u.id,
    appId: u.appId,
    username: u.username,
    createdBy: authorOf(u.createdByUserId, authors, u.createdByExtension),
    updatedBy: authorOf(u.updatedByUserId, authors, u.updatedByExtension),
    imported: u.imported === true,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function assemble(row: typeof basicAuthTable.$inferSelect): BasicAuthUser {
  return {
    id: row.id,
    appId: row.appId,
    username: row.username,
    passwordEnc: row.passwordEnc,
    imported: row.imported,
    createdByUserId: row.createdByUserId,
    createdByExtension: row.createdByExtension,
    updatedByUserId: row.updatedByUserId,
    updatedByExtension: row.updatedByExtension,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function withAuthors(u: BasicAuthUser): Promise<BasicAuthUserDTO> {
  const authors = await loadUserIdentities([
    u.createdByUserId,
    u.updatedByUserId,
  ]);
  return toDTO(u, authors);
}

export async function listBasicAuthUsers(
  appId: string,
): Promise<BasicAuthUserDTO[]> {
  if (!(await hasAppCapability(appId, "manage_basic_auth"))) return [];
  const rows = await getDb()
    .select()
    .from(basicAuthTable)
    .where(eq(basicAuthTable.appId, appId))
    .orderBy(asc(basicAuthTable.username));
  const users = rows.map(assemble);
  const authors = await loadUserIdentities(
    users.flatMap((u) => [u.createdByUserId, u.updatedByUserId]),
  );
  return users.map((u) => toDTO(u, authors));
}

export async function revealBasicAuthPassword(id: string): Promise<string> {
  const [row] = await getDb()
    .select()
    .from(basicAuthTable)
    .where(eq(basicAuthTable.id, id))
    .limit(1);
  if (!row) throw userError("apps.basicAuth.notFound");
  try {
    await requireAppCapability(row.appId, "manage_basic_auth");
    await requireAppCapability(row.appId, "reveal_secrets");
  } catch (e) {
    if ((e as Error).message === "App not found")
      throw userError("apps.basicAuth.notFound");
    throw e;
  }
  const password = decryptSecret(row.passwordEnc);
  if (password === "")
    throw userError("apps.basicAuth.undecryptable", {
      username: row.username,
    });
  return password;
}

export async function addBasicAuthUser(
  appId: string,
  username: string,
  password: string,
  opts?: {
    imported?: boolean;
  },
): Promise<BasicAuthUserDTO> {
  const { membership, userId } = await requireAppCapability(
    appId,
    "manage_basic_auth",
  );
  const actor = await actorName();
  if (!(await appInTeam(appId, membership.teamId)))
    throw userError("apps.notFound");
  const name = username.trim();
  if (!USERNAME_RE.test(name))
    throw userError("apps.basicAuth.usernameInvalid");
  if (!password) throw userError("auth.signIn.passwordRequired");

  const dup = await getDb()
    .select({ id: basicAuthTable.id })
    .from(basicAuthTable)
    .where(
      and(eq(basicAuthTable.appId, appId), eq(basicAuthTable.username, name)),
    )
    .limit(1);
  if (dup.length > 0) throw userError("apps.basicAuth.userExists");
  if (!opts?.imported) {
    assertPasswordPolicy(password);
    await assertPasswordNotPwned(password);
  }

  const now = nowIso();
  const row = {
    id: newId("bau"),
    appId,
    username: name,
    passwordEnc: encryptSecret(password),
    imported: opts?.imported === true,
    createdByUserId: userId,
    createdByExtension: currentExtension(),
    updatedByUserId: userId,
    updatedByExtension: currentExtension(),
    createdAt: now,
    updatedAt: now,
  };
  await getDb().insert(basicAuthTable).values(row);
  await recordActivity(
    "domain",
    activityText("domains.basicAuthAdded", { name }),
    actor,
    appId,
  );
  return withAuthors(assemble(row));
}

export async function updateBasicAuthUserPassword(
  id: string,
  password: string,
): Promise<BasicAuthUserDTO> {
  const actor = await actorName();
  if (!password) throw userError("auth.signIn.passwordRequired");
  const [existing] = await getDb()
    .select()
    .from(basicAuthTable)
    .where(eq(basicAuthTable.id, id))
    .limit(1);
  if (!existing) throw userError("apps.basicAuth.notFound");
  const { membership, userId } = await requireAppCapability(
    existing.appId,
    "manage_basic_auth",
  );
  if (!(await appInTeam(existing.appId, membership.teamId)))
    throw userError("apps.basicAuth.notFound");
  assertPasswordPolicy(password);
  await assertPasswordNotPwned(password);
  const updated = {
    ...existing,
    passwordEnc: encryptSecret(password),
    updatedByUserId: userId,
    updatedByExtension: currentExtension(),
    updatedAt: nowIso(),
  };
  await getDb()
    .update(basicAuthTable)
    .set({
      passwordEnc: updated.passwordEnc,
      updatedByUserId: updated.updatedByUserId,
      updatedByExtension: updated.updatedByExtension,
      updatedAt: updated.updatedAt,
    })
    .where(eq(basicAuthTable.id, id));
  await recordActivity(
    "domain",
    activityText("domains.basicAuthUpdated", { name: existing.username }),
    actor,
    existing.appId,
  );
  return withAuthors(assemble(updated));
}

export async function removeBasicAuthUser(id: string): Promise<string> {
  const actor = await actorName();
  const [existing] = await getDb()
    .select()
    .from(basicAuthTable)
    .where(eq(basicAuthTable.id, id))
    .limit(1);
  if (!existing) throw userError("apps.basicAuth.notFound");
  const { membership } = await requireAppCapability(
    existing.appId,
    "manage_basic_auth",
  );
  if (!(await appInTeam(existing.appId, membership.teamId)))
    throw userError("apps.basicAuth.notFound");
  await getDb().delete(basicAuthTable).where(eq(basicAuthTable.id, id));
  await recordActivity(
    "domain",
    activityText("domains.basicAuthRemoved", { name: existing.username }),
    actor,
    existing.appId,
  );
  return existing.appId;
}

export async function basicAuthUsersValue(appId: string): Promise<string> {
  const rows = await getDb()
    .select()
    .from(basicAuthTable)
    .where(eq(basicAuthTable.appId, appId))
    .orderBy(asc(basicAuthTable.username));
  if (rows.length === 0) return "";
  const lines = await Promise.all(
    rows.map((r) => {
      const password = decryptSecret(r.passwordEnc);
      if (password === "")
        throw userError("apps.basicAuth.renderUndecryptable", {
          username: r.username,
        });
      return htpasswdLine(r.username, password);
    }),
  );
  return lines.join(",");
}

// Ungated like basicAuthUsersValue: the screenshot browser answers the app's own login with it.
export async function basicAuthCredentialForCapture(
  appId: string,
): Promise<{ username: string; password: string } | null> {
  const [row] = await getDb()
    .select()
    .from(basicAuthTable)
    .where(eq(basicAuthTable.appId, appId))
    .orderBy(asc(basicAuthTable.createdAt))
    .limit(1);
  if (!row) return null;
  const password = tryDecryptSecret(row.passwordEnc);
  return password.ok
    ? { username: row.username, password: password.value }
    : null;
}

export async function appHasBasicAuth(appId: string): Promise<boolean> {
  const hit = await getDb()
    .select({ id: basicAuthTable.id })
    .from(basicAuthTable)
    .where(eq(basicAuthTable.appId, appId))
    .limit(1);
  return hit.length > 0;
}
