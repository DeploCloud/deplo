import "server-only";

import { and, eq, ne, sql } from "drizzle-orm";

import { insertUserCore } from "../../auth/create-account";
import { assertPasswordPolicy } from "../../auth/credential-rules";
import { actorName } from "../../auth/current-user";
import {
  setUserPassword,
  userHasPassword,
} from "../../auth/password-credential";
import { logout, startSessionFor } from "../../auth/sign-in";
import { isStaffUser } from "../../auth/staff-two-factor";
import { getDb, type DbTx } from "../../db/client";
import { memberships } from "../../db/schema/control-plane/access-control";
import { accountLinks } from "../../db/schema/control-plane/account-links";
import { users } from "../../db/schema/control-plane/identity";
import { isUniqueViolation } from "../../db/unique-violation";
import { activityText, type ActivityText } from "../../i18n/activity-text";
import { asLocale } from "../../i18n/locales";
import { UserError, userError } from "../../i18n/user-error";
import { requireInstanceAdmin } from "../../membership";
import { emailLocale, notifyText } from "../../notify/text";
import { assertPasswordNotPwned } from "../../pwned-password";
import { uniqueUsername } from "../../username";
import { recordActivity } from "../activity";
import { sendInstanceEmail } from "../instance-settings/instance-email";
import { instancePublicBaseUrl } from "../instance-settings/settings-store";
import {
  consumeLink,
  insertLink,
  liveLink,
  voidActivationLinks,
  type IssuedLink,
} from "./store";

const ACTIVATION_TTL_MS = 7 * 24 * 60 * 60_000;

function cleanEmail(raw: string): string {
  const email = raw.toLowerCase().trim();
  if (!email.includes("@")) throw userError("account.emailInvalid");
  return email;
}

const NAME_MAX = 100;

// It goes into an email of the instance's, and a stranger may have typed it.
export function cleanName(raw: string): string {
  const name = raw.trim();
  if (!name) throw userError("account.nameRequired");
  if (name.length > NAME_MAX || /[\r\n]|:\/\//.test(name))
    throw userError("accountLinks.nameInvalid", { max: NAME_MAX });
  return name;
}

const emailClash = (e: unknown) => isUniqueViolation(e, "users_email_lower_uq");
const usernameClash = (e: unknown) =>
  isUniqueViolation(e, "users_username_uq") ||
  (e instanceof UserError && e.key === "account.usernameTaken");

// The person's teams keep the entry; with none yet, it is the instance's own.
async function recordForPerson(
  userId: string,
  text: ActivityText,
  actor: string,
): Promise<void> {
  const rows = await getDb()
    .selectDistinct({ teamId: memberships.teamId })
    .from(memberships)
    .where(eq(memberships.userId, userId));
  for (const { teamId } of rows.length ? rows : [{ teamId: null }])
    await recordActivity("instance", text, actor, null, teamId);
}

// The person's row is always locked before their links, so no two of these can deadlock.
async function lockPerson(tx: DbTx, userId: string) {
  const [person] = await tx
    .select({
      name: users.name,
      email: users.email,
      suspended: users.suspended,
    })
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
  if (!person) throw userError("account.userNotFound");
  return {
    ...person,
    active: await userHasPassword(userId, tx),
    staff: await isStaffUser(userId, tx),
  };
}

export interface PendingUserInput {
  email: string;
  name: string;
  locale: string | null;
}

/** Staff: an account with no password. Its person chooses one from an activation link. */
export async function createPendingUser(
  input: PendingUserInput,
): Promise<{ userId: string }> {
  await requireInstanceAdmin();
  return insertPendingUser(input);
}

/** Ungated, for the Hosting extension too: the caller holds its own gate. */
export async function insertPendingUser(
  input: PendingUserInput,
): Promise<{ userId: string }> {
  const email = cleanEmail(input.email);
  const name = cleanName(input.name);
  const locale = asLocale(input.locale);
  if (input.locale && !locale) throw userError("locale.unknown");
  const actor = await actorName();
  const create = () =>
    getDb().transaction(async (tx) => {
      const taken = await tx.select({ username: users.username }).from(users);
      return insertUserCore(tx, {
        username: uniqueUsername(name, new Set(taken.map((u) => u.username))),
        name,
        email,
        password: null,
        locale,
      });
    });
  // Two people of one name at once pick the same free username: whoever loses picks again.
  const { id: userId } = await create()
    .catch((e) => {
      if (usernameClash(e)) return create();
      throw e;
    })
    .catch((e) => {
      throw emailClash(e) ? userError("account.emailTaken") : e;
    });
  await recordForPerson(
    userId,
    activityText("instance.userCreated", { name }),
    actor,
  );
  return { userId };
}

async function newActivationLink(userId: string) {
  const base = await instancePublicBaseUrl();
  return getDb().transaction(async (tx) => {
    const { name, email, active, staff } = await lockPerson(tx, userId);
    if (staff) throw userError("accountLinks.staffPending");
    if (active) throw userError("accountLinks.alreadyActive");
    await voidActivationLinks(tx, userId);
    const link = await insertLink(tx, base, {
      kind: "activation",
      userId,
      ttlMs: ACTIVATION_TTL_MS,
    });
    return { name, email, link };
  });
}

/** Staff: a link to choose the first password, for whoever delivers it themselves. The one before stops working. */
export async function issueActivationLink(userId: string): Promise<IssuedLink> {
  await requireInstanceAdmin();
  return makeActivationLink(userId);
}

/** Ungated, for the Hosting extension too: the caller holds its own gate. */
export async function makeActivationLink(userId: string): Promise<IssuedLink> {
  const actor = await actorName();
  const { name, link } = await newActivationLink(userId);
  await recordForPerson(
    userId,
    activityText("instance.activationLink", { name }),
    actor,
  );
  return link;
}

export interface ActivationWording {
  subject?: string;
  text?: string;
}

/** Staff: the same link, by the instance's email. `custom` is their own wording; the link always follows it. */
export async function sendActivationEmail(
  userId: string,
  custom?: ActivationWording,
): Promise<void> {
  await requireInstanceAdmin();
  await mailActivationLink(userId, custom);
}

/** Ungated, for the Hosting extension too: the caller holds its own gate. */
export async function mailActivationLink(
  userId: string,
  custom: ActivationWording = {},
): Promise<{ expiresAt: string }> {
  const actor = await actorName();
  const { name, email, link } = await newActivationLink(userId);
  const locale = await emailLocale(email);
  const text = custom.text?.trim();
  await sendInstanceEmail({
    to: email,
    subject:
      custom.subject?.trim() ||
      notifyText(locale, "instanceEmail.activation.subject"),
    text: text
      ? `${text}\n\n${link.url}`
      : notifyText(locale, "instanceEmail.activation.body", {
          name,
          url: link.url,
        }),
  });
  await recordForPerson(
    userId,
    activityText("instance.activationEmail", { name }),
    actor,
  );
  return { expiresAt: link.expiresAt };
}

/** Staff: fix the address before the person is in. Links sent to the old one stop working. */
export async function changePendingEmail(
  userId: string,
  email: string,
): Promise<void> {
  await requireInstanceAdmin();
  await writePendingEmail(userId, email);
}

/** Ungated, for the Hosting extension too: the caller holds its own gate. */
export async function writePendingEmail(
  userId: string,
  rawEmail: string,
): Promise<void> {
  const email = cleanEmail(rawEmail);
  const actor = await actorName();
  const write = getDb().transaction(async (tx) => {
    const person = await lockPerson(tx, userId);
    if (person.staff) throw userError("accountLinks.staffPending");
    if (person.active) throw userError("accountLinks.emailLocked");
    const [taken] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(ne(users.id, userId), eq(sql`lower(${users.email})`, email)))
      .limit(1);
    if (taken) throw userError("account.emailTaken");
    await tx.update(users).set({ email }).where(eq(users.id, userId));
    await voidActivationLinks(tx, userId);
    return person.name;
  });
  const name = await write.catch((e) => {
    throw emailClash(e) ? userError("account.emailTaken") : e;
  });
  await recordForPerson(
    userId,
    activityText("instance.pendingEmail", { name }),
    actor,
  );
}

/** Who a live activation link is for; null when it no longer works. Reading it does not spend it. */
export async function activationLinkInfo(
  rawToken: string,
): Promise<{ name: string; email: string } | null> {
  const [row] = await getDb()
    .select({ userId: users.id, name: users.name, email: users.email })
    .from(accountLinks)
    .innerJoin(users, eq(users.id, accountLinks.userId))
    .where(liveLink("activation", rawToken))
    .limit(1);
  if (!row || (await userHasPassword(row.userId))) return null;
  if (await isStaffUser(row.userId)) return null;
  return { name: row.name, email: row.email };
}

/** The person themselves: choose the first password and sign in. The link is the only proof. */
export async function activate(
  rawToken: string,
  password: string,
): Promise<void> {
  if (!(await activationLinkInfo(rawToken)))
    throw userError("accountLinks.linkInvalid");
  assertPasswordPolicy(password);
  await assertPasswordNotPwned(password);
  const email = await getDb().transaction(async (tx) => {
    const [found] = await tx
      .select({ userId: accountLinks.userId })
      .from(accountLinks)
      .where(liveLink("activation", rawToken))
      .limit(1);
    if (!found) throw userError("accountLinks.linkInvalid");
    const person = await lockPerson(tx, found.userId);
    // Under the lock: staff may have set a password, changed the email or promoted them while this page was open.
    if (
      person.active ||
      person.staff ||
      !(await consumeLink(tx, "activation", rawToken))
    )
      throw userError("accountLinks.linkInvalid");
    if (person.suspended) throw userError("auth.signIn.suspended");
    await setUserPassword(found.userId, password, tx);
    return person.email;
  });
  await logout();
  await startSessionFor(email, password);
}
