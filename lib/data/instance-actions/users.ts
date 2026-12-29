import "server-only";

import { V1Error } from "../../extensions/host/v1";
import { UserError, userError } from "../../i18n/user-error";
import {
  cleanName,
  insertPendingUser,
  mailActivationLink,
  makeActivationLink,
  writePendingEmail,
} from "../account-links/activation";
import { makeLoginLink } from "../account-links/login-link";
import {
  exportUser,
  readUser,
  setUserIdentity,
  type UserRecord,
} from "../members/user-account";
import { requireInstanceBadge } from "./gate";
import type { InstanceRunners } from "./runners";

// No key of a billing system changes or opens a staff account (design §6.9).
async function requireCustomer(userId: string): Promise<UserRecord> {
  const user = await readUser({ userId });
  if (!user) throw userError("account.userNotFound");
  if (user.staff) throw userError("members.users.staff");
  return user;
}

const taken = (e: unknown): never => {
  if (e instanceof UserError && e.key === "account.emailTaken")
    throw new V1Error("CONFLICT", e.message);
  throw e;
};

export const userActions: InstanceRunners<
  | "users.provision"
  | "users.read"
  | "users.update"
  | "users.activation_link"
  | "users.login_link"
  | "users.export"
> = {
  "users.provision": async (i) => {
    requireInstanceBadge("manage_users");
    const { userId } = await insertPendingUser(i).catch(taken);
    return { userId };
  },
  "users.read": async ({ userId, email }) => {
    requireInstanceBadge("view_users");
    return readUser(userId ? { userId } : { email: email! });
  },
  "users.update": async ({ userId, email, ...identity }, { actor }) => {
    requireInstanceBadge("manage_users");
    const { activated } = await requireCustomer(userId);
    // What can be refused comes first, and then nothing has changed.
    if (identity.name !== undefined && !activated) cleanName(identity.name);
    if (email !== undefined)
      await writePendingEmail(userId, email).catch(taken);
    await setUserIdentity(userId, identity, { actor });
    return null;
  },
  "users.activation_link": async ({ userId, send }) => {
    requireInstanceBadge("manage_users");
    await requireCustomer(userId);
    if (!send) return makeActivationLink(userId);
    const { expiresAt } = await mailActivationLink(userId);
    return { sent: true, expiresAt };
  },
  "users.login_link": async ({ userId, teamId, appId }) => {
    requireInstanceBadge("manage_users");
    await requireCustomer(userId);
    return makeLoginLink(userId, appId ? { appId } : { teamId: teamId! });
  },
  "users.export": async ({ userId, cursor }) => {
    requireInstanceBadge("manage_users");
    await requireCustomer(userId);
    return exportUser(userId, cursor);
  },
};
