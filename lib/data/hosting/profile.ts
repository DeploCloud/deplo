import "server-only";

import { eq, isNull } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { users } from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { nowIso } from "../../ids";
import { userError } from "../../i18n/user-error";

// EXT-4: the instance's profile, chosen by the installer and never changed afterwards.
export type InstanceProfile = "standard" | "hosting";

// A scalar global: the test runner puts it back after each file, and a written profile never changes.
const KEY = Symbol.for("deplo.instance-profile");
const slot = globalThis as unknown as { [KEY]?: InstanceProfile };

export async function instanceProfile(
  db: DbTx | ReturnType<typeof getDb> = getDb(),
): Promise<InstanceProfile> {
  const known = slot[KEY];
  if (known) return known;
  const [row] = await db
    .select({ profile: instanceSettings.profile })
    .from(instanceSettings)
    .limit(1);
  if (row?.profile !== "hosting" && row?.profile !== "standard")
    return "standard";
  return (slot[KEY] = row.profile);
}

export async function isHostingProfile(
  db?: DbTx | ReturnType<typeof getDb>,
): Promise<boolean> {
  return (await instanceProfile(db)) === "hosting";
}

/** For what only a hosting provider sells: plans, payment links, vCPUs per core. */
export async function assertHostingProfile(): Promise<void> {
  if (!(await isHostingProfile())) throw userError("teams.hostingOnly");
}

/** At boot: writes the profile once, from DEPLO_PROFILE, and only on an instance nobody uses yet. */
export async function writeProfileAtBoot(
  env: string | undefined = process.env.DEPLO_PROFILE,
): Promise<InstanceProfile> {
  const db = getDb();
  const [row] = await db
    .select({ profile: instanceSettings.profile })
    .from(instanceSettings)
    .limit(1);
  if (row?.profile === "hosting" || row?.profile === "standard")
    return row.profile;
  // An existing Deplo never becomes a hosting one: its teams and servers were not built for it.
  const [anyone] = await db.select({ id: users.id }).from(users).limit(1);
  const profile: InstanceProfile =
    env?.trim() === "hosting" && !anyone ? "hosting" : "standard";
  const set = {
    profile,
    // No admin exists yet to turn it on through the settings.
    ...(profile === "hosting" ? { extensionsEnabled: true } : {}),
    updatedAt: nowIso(),
  };
  await db
    .insert(instanceSettings)
    .values({ id: "default", ...set })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set,
      setWhere: isNull(instanceSettings.profile),
    });
  const [after] = await db
    .select({ profile: instanceSettings.profile })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, "default"));
  return (after?.profile as InstanceProfile | undefined) ?? profile;
}
