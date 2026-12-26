import "server-only";

import { and, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb, type DbTx } from "../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../db/schema/control-plane/identity";
import { instanceSettings as instanceSettingsTable } from "../db/schema/control-plane/instance";
import { ensureTeamRoles } from "../data/roles/builtin-roles";
import { syncExtensionGrants } from "../data/roles/extension-grants";
import { roleAssignment } from "../data/roles/role-assignment";
import { monogramColor } from "../avatar-colors";
import type { Capability, Role, User } from "../types/identity";
import type { Team } from "../types/team";
import { capabilitiesForRole, cleanCapabilities } from "../membership-shared";
import { normalizeUsername, uniqueUsername } from "../username";
import {
  isValidTeamAvatarValue,
  isValidUserAvatarValue,
  randomFaceValue,
} from "../apps/avatar-shared";
import { randomBytes } from "node:crypto";
import { pickTeamSlug } from "../team-path";
import { assertPasswordNotPwned } from "../pwned-password";
import type { Locale } from "../i18n/locales";
import { userError } from "../i18n/user-error";
import { assertPasswordPolicy, assertValidUsername } from "./credential-rules";
import { insertCredentialAccount } from "./password-credential";

export async function insertUserCore(
  tx: DbTx,
  input: {
    username: string;
    name: string;
    email: string;
    // null: no credential until an activation link sets one.
    password: string | null;
    image?: string | null;
    locale?: Locale | null;
  },
  opts: {
    isInstanceAdmin?: boolean;
    userRole?: string;
    mustChangePassword?: boolean;
  } = {},
): Promise<User> {
  const dup = await tx
    .select({ username: usersTable.username, email: usersTable.email })
    .from(usersTable)
    .where(
      or(
        eq(usersTable.username, input.username),
        eq(sql`lower(${usersTable.email})`, input.email),
      ),
    )
    .limit(1);
  if (dup[0]?.username === input.username)
    throw userError("account.usernameTaken");
  if (dup[0]) throw userError("account.emailTaken");

  const avatarColor = monogramColor(input.name);

  const now = new Date().toISOString();
  const user: User = {
    id: `usr_${randomBytes(8).toString("hex")}`,
    email: input.email,
    username: input.username,
    name: input.name,
    role: (opts.userRole ?? "member") as User["role"],
    avatarColor,
    createdAt: now,
    isInstanceAdmin: opts.isInstanceAdmin ?? false,
    suspended: false,
  };
  await tx.insert(usersTable).values({
    id: user.id,
    email: user.email,
    username: user.username,
    name: user.name,
    role: user.role,
    isInstanceAdmin: user.isInstanceAdmin ?? false,
    suspended: false,
    mustChangePassword: opts.mustChangePassword ?? false,
    avatarColor: user.avatarColor,
    image: input.image ?? randomFaceValue(),
    locale: input.locale ?? null,
    createdAt: user.createdAt,
    updatedAt: now,
  });
  if (input.password !== null)
    await insertCredentialAccount(tx, user.id, input.password);
  return user;
}

export function cleanOwnerFields(input: {
  username?: string | null;
  name: string;
  teamName: string;
  image?: string | null;
  teamImage?: string | null;
}) {
  const username = input.username?.trim()
    ? normalizeUsername(input.username)
    : uniqueUsername(input.name, new Set());
  assertValidUsername(username);

  const name = input.name.trim();
  if (!name) throw userError("account.nameRequired");

  const teamName = input.teamName.trim();
  if (!teamName) throw userError("teams.nameRequired");
  const image = input.image?.trim() || null;
  if (image && !isValidUserAvatarValue(image))
    throw userError("account.pictureUnsupported");
  const teamImage = input.teamImage?.trim() || null;
  if (teamImage && !isValidTeamAvatarValue(teamImage))
    throw userError("teams.pictureUnsupported");
  return { username, name, teamName, image, teamImage };
}

// Refuses a name another team holds and answers the slug to store; `own` is the team being renamed.
export async function claimTeamName(
  tx: DbTx,
  teamName: string,
  own?: string,
): Promise<string> {
  const others = (
    await tx
      .select({
        id: teamsTable.id,
        name: teamsTable.name,
        slug: teamsTable.slug,
      })
      .from(teamsTable)
  ).filter((t) => t.id !== own);
  if (others.some((t) => t.name.toLowerCase() === teamName.toLowerCase()))
    throw userError("teams.nameTaken");
  return pickTeamSlug(
    teamName,
    others.map((t) => t.slug),
  );
}

export async function createAccountWithTeam(
  input: {
    username?: string | null;
    name: string;
    email: string;
    password: string;
    teamName: string;
    image?: string | null;
    teamImage?: string | null;
  },
  opts: {
    guard?: (tx: DbTx) => Promise<void>;
    isInstanceAdmin?: boolean;
    isInstanceOwner?: boolean;
    temporaryPassword?: boolean;
  } = {},
): Promise<{ user: User; team: Team }> {
  const { username, name, teamName, image, teamImage } =
    cleanOwnerFields(input);

  const email = input.email.toLowerCase().trim();
  if (!email.includes("@")) throw userError("account.emailInvalid");

  // A temporary password is the host's, not a person's choice: it only has to be replaced.
  if (!opts.temporaryPassword) {
    assertPasswordPolicy(input.password);
    await assertPasswordNotPwned(input.password);
  }

  const now = new Date().toISOString();

  const result = await getDb().transaction(async (tx) => {
    if (opts.guard) await opts.guard(tx);

    const user = await insertUserCore(
      tx,
      { username, name, email, password: input.password, image },
      {
        isInstanceAdmin: opts.isInstanceAdmin,
        userRole: "owner",
        mustChangePassword: opts.temporaryPassword,
      },
    );

    if (opts.isInstanceOwner) {
      const claimed = await tx
        // Also the atomic first-run guard: the crown is claimed in the same transaction as the account it belongs to.
        .insert(instanceSettingsTable)
        .values({ id: "default", ownerUserId: user.id, updatedAt: now })
        .onConflictDoUpdate({
          target: instanceSettingsTable.id,
          set: { ownerUserId: user.id, updatedAt: now },
          setWhere: isNull(instanceSettingsTable.ownerUserId),
        })
        .returning({ id: instanceSettingsTable.id });
      if (claimed.length === 0) throw userError("auth.setup.done");
    }

    const finalSlug = await claimTeamName(tx, teamName);

    const team: Team = {
      id: `team_${randomBytes(8).toString("hex")}`,
      name: teamName,
      slug: finalSlug,
      plan: "pro",
      founderUserId: user.id,
      avatarUrl: teamImage,
      createdAt: now,
    };
    const membershipId = `mbr_${randomBytes(8).toString("hex")}`;
    const ownerCaps = capabilitiesForRole("owner");

    await tx.insert(teamsTable).values({
      id: team.id,
      name: team.name,
      slug: team.slug,
      plan: team.plan,
      founderUserId: team.founderUserId,
      image: teamImage,
      createdAt: team.createdAt,
    });
    await tx.insert(membershipsTable).values({
      id: membershipId,
      userId: user.id,
      teamId: team.id,
      role: "owner",
      createdAt: now,
    });
    await tx
      .insert(membershipCapabilitiesTable)
      .values(ownerCaps.map((c) => ({ membershipId, capability: c })));

    return { user, team };
  });
  return result;
}

// A host's provisioning hands the customer this password; the wizard replaces it on the first sign-in.
export async function createOwnerWithTemporaryPassword(
  email: string,
  password: string,
): Promise<User> {
  if (password.length < 8)
    throw userError("auth.setup.temporaryPasswordShort", { min: 8 });
  const { user } = await createAccountWithTeam(
    { name: "Owner", email, password, teamName: "Workspace" },
    {
      isInstanceAdmin: true,
      isInstanceOwner: true,
      temporaryPassword: true,
      guard: async (tx) => {
        const n = (await tx.select({ n: count() }).from(usersTable))[0]!.n;
        if (n > 0) throw userError("auth.setup.hasAccount");
      },
    },
  );
  return user;
}

export async function createAccountWithTeams(
  input: {
    username: string;
    name: string;
    email: string;
    password: string;
    image?: string | null;
  },
  assignments: { teamId: string; role: Role; capabilities: Capability[] }[],
  opts: { guard?: (tx: DbTx) => Promise<void> } = {},
): Promise<{ user: User; activeTeamId: string }> {
  const username = normalizeUsername(input.username);
  assertValidUsername(username);
  const name = input.name.trim();
  if (!name) throw userError("account.nameRequired");
  const email = input.email.toLowerCase().trim();
  if (!email.includes("@")) throw userError("account.emailInvalid");
  const image = input.image?.trim() || null;
  if (image && !isValidUserAvatarValue(image))
    throw userError("account.pictureUnsupported");
  assertPasswordPolicy(input.password);
  await assertPasswordNotPwned(input.password);
  if (assignments.length === 0) throw userError("auth.register.noTeams");

  return getDb().transaction(async (tx) => {
    if (opts.guard) await opts.guard(tx);

    const live = await tx
      .select({ id: teamsTable.id })
      .from(teamsTable)
      .where(
        and(
          inArray(
            teamsTable.id,
            assignments.map((a) => a.teamId),
          ),
          // A team in closure is gone for its members.
          isNull(teamsTable.terminateAfter),
        ),
      );
    const liveIds = new Set(live.map((r) => r.id));
    const resolved = assignments.filter((a) => liveIds.has(a.teamId));
    if (resolved.length === 0) throw userError("auth.register.teamsGone");

    const user = await insertUserCore(
      tx,
      { username, name, email, password: input.password, image },
      { isInstanceAdmin: false, userRole: "member" },
    );

    const now = new Date().toISOString();
    for (const a of resolved) {
      const membershipId = `mbr_${randomBytes(8).toString("hex")}`;
      const role = a.capabilities.length
        ? null
        : await roleAssignment(
            tx,
            a.teamId,
            (await ensureTeamRoles(tx, a.teamId)).get(a.role)!,
          );
      const caps =
        role?.capabilities ?? cleanCapabilities(a.capabilities, a.role);
      await tx.insert(membershipsTable).values({
        id: membershipId,
        userId: user.id,
        teamId: a.teamId,
        role: a.role,
        roleId: role?.roleId ?? null,
        createdAt: now,
      });
      await tx
        .insert(membershipCapabilitiesTable)
        .values(caps.map((c) => ({ membershipId, capability: c })));
      if (role) {
        await syncExtensionGrants(tx, { membershipIds: [membershipId] });
        continue;
      }
      // Gives them the role their set matches, with its extensions' function permissions.
      await ensureTeamRoles(tx, a.teamId);
    }
    return { user, activeTeamId: resolved[0].teamId };
  });
}
