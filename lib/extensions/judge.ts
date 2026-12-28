import "server-only";

import {
  type ActionPermission,
  type Caller,
  fetchDestination,
  type Manifest,
  NEVER_GRANTED,
  readAction,
  STORAGE_CALLS,
} from "@deplocloud/sdk/manifest";
import { eq } from "drizzle-orm";

import {
  type Clicker,
  runWithIdentity,
  withoutIdentity,
} from "../auth/request-context";
import { staffNeedsTwoFactor } from "../auth/staff-two-factor";
import { getDb } from "../db/client";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { users } from "../db/schema/control-plane/identity";
// eslint-disable-next-line no-restricted-imports -- a read of the stored profile, one of the Judge's locks: nothing acts.
import { instanceProfile } from "../data/hosting/profile";
import { newId, nowIso } from "../ids";
import {
  memberExtensionGrants,
  memberHoldsTeamWide,
  isInstanceAdmin,
  memberReachesResource,
  membershipFor,
  storedInstanceAdmin,
  userInstanceGrants,
} from "../membership";
import { NODE_GRANTABLE_CAPABILITIES } from "../membership-shared";
import { ALL_CAPABILITIES, type Capability } from "../types/identity";
import {
  EXTENSION_ACTIONS,
  EXTENSION_ONLY_PERMISSIONS,
  INSTANCE,
  INSTANCE_ACTIONS,
  type InstancePermission,
  isExtensionAction,
  isInstanceAction,
  PARAMETRIZED_PERMISSIONS,
} from "./catalog";
import { isV1Read } from "./host/v1";
import { approvedDestinations, storedSettings } from "./settings";
import { trustedSigner } from "./signing-keys";

export type Trigger = "ui" | "cron" | "event" | "webhook" | "install";

export type Installation = Pick<
  typeof extensionInstallations.$inferSelect,
  "slug" | "status" | "origin" | "signedBy" | "manifest"
>;

type ProfileRow = Pick<Installation, "origin" | "signedBy" | "manifest">;

// Locks 2 and 3 of ADR-0053: from the profile and signed, then of the profile this Deplo has.
async function profileProblem(row: ProfileRow): Promise<string | null> {
  if (row.origin !== "profile" || !trustedSigner(row.signedBy))
    return "the installation is not the profile's, signed";
  const profile = await instanceProfile();
  return profile !== "standard" &&
    (row.manifest as Partial<Manifest>).profile === profile
    ? null
    : "the extension is not for this Deplo's profile";
}

/** Whether this is the extension of the instance's own profile, signed by a key Deplo trusts; asked again on every use. */
export async function profileInstallation(row: ProfileRow): Promise<boolean> {
  return (await profileProblem(row)) === null;
}

export async function installationOf(
  run: Run,
): Promise<Installation | undefined> {
  const [row] = await getDb()
    .select({
      slug: extensionInstallations.slug,
      status: extensionInstallations.status,
      origin: extensionInstallations.origin,
      signedBy: extensionInstallations.signedBy,
      manifest: extensionInstallations.manifest,
    })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, run.installationId ?? ""))
    .limit(1);
  return row;
}

/** One trigger: a click runs for its person, anything else runs as the extension alone. */
export interface Run {
  id: string;
  // Null only on Deplo's own drop of data no installation is on record for.
  installationId: string | null;
  teamId: string | null;
  userId: string | null;
  fn: string | null;
}

export type RefusalCode =
  "FORBIDDEN" | "RATE_LIMITED" | "BAD_INPUT" | "UNAVAILABLE" | "CONFLICT";

/** A no of the Judge, with its code; the reason stays in the log. */
export class ExtensionRefused extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string = code,
  ) {
    super(message);
  }
}

/** The one answer to a filter's "no", so the extension learns nothing from it. */
export class ExtensionForbidden extends ExtensionRefused {
  constructor() {
    super("FORBIDDEN");
  }
}

/** What a check after the filters refuses with: rate, support, input or quota (architecture §3). */
export interface Refusal {
  code: Exclude<RefusalCode, "FORBIDDEN">;
  reason: string;
  message: string;
}

const NO_TEAM: Refusal = {
  code: "BAD_INPUT",
  reason: "a Deplo action needs a team",
  message:
    "Deplo found no team for this call: name an existing resource, or give a teamId.",
};

export const isNoTeam = (e: unknown) =>
  e instanceof ExtensionRefused && e.message === NO_TEAM.message;

// Only `judge` issues one, and the Executor spends each one once (ADR-0053).
const issued = new WeakSet<Decision>();

declare const issuedByJudge: unique symbol;

export type Decision = Readonly<{
  slug: string;
  installationId: string | null;
  runId: string;
  teamId: string | null;
  userId: string | null;
  capability: Capability | null;
  // The one permission of an instance action, on its own or beside `capability`.
  instancePermission: InstancePermission | null;
  // Set on a staff click: the extension acts alone, and this is who it names (ADR-0053, amendment 3).
  clicker: Clicker | null;
  // A fetch to an address an admin allowed to be private.
  privateToo: boolean;
  [issuedByJudge]: true;
}>;

const issue = (fields: Omit<Decision, typeof issuedByJudge>): Decision => {
  const d = Object.freeze({ ...fields }) as Decision;
  issued.add(d);
  return d;
};

/** Opens the group every decision of one trigger lands in; no row, no run. */
export async function openRun(input: {
  installationId: string | null;
  trigger: Trigger;
  teamId: string | null;
  // The clicked function on a "ui" run, else the name the extension gives its work.
  mainAction: string;
  userId?: string;
}): Promise<Run> {
  const userId = input.userId ?? null;
  if ((input.trigger === "ui") !== (userId !== null))
    throw new Error("Only a click runs for a person.");
  if (input.installationId === null && input.trigger !== "install")
    throw new Error("Only Deplo runs with no installation.");
  const id = newId("extrun");
  await getDb().insert(extensionRuns).values({
    id,
    installationId: input.installationId,
    teamId: input.teamId,
    triggeredByUser: userId,
    trigger: input.trigger,
    mainAction: input.mainAction,
    startedAt: nowIso(),
  });
  return {
    id,
    installationId: input.installationId,
    teamId: input.teamId,
    userId,
    fn: userId ? input.mainAction : null,
  };
}

// Deplo's own DDL on `ext_<slug>`: building it at install, dropping it when the admin deletes the data.
export const STORAGE_SCHEMA = "storage.schema";
export const STORAGE_DROP = "storage.drop";
// An admin setting one of the extension's settings: a worker only reads them.
export const SETTINGS_WRITE = "settings.write";
const DEPLO_OWN: readonly string[] = [
  STORAGE_SCHEMA,
  STORAGE_DROP,
  SETTINGS_WRITE,
];
// A worker never gets one: only the run Deplo opened for that one action.
const deploRuns = new WeakMap<Run, string>();
// The slug of a run with no installation behind it: its data is all that is left.
const orphanSlugs = new WeakMap<Run, string>();

async function judgeDeploOwn(
  installationId: string | null,
  action: string,
  mainAction: string,
  target: string,
  check?: () => Promise<Refusal | null>,
  slug?: string,
): Promise<Decision> {
  const run = await openRun({
    installationId,
    trigger: "install",
    teamId: null,
    mainAction,
  });
  deploRuns.set(run, action);
  if (slug) orphanSlugs.set(run, slug);
  return judge(run, { action, teamId: null, target }, check);
}

/** Judges the DDL of an install or an update in a run of its own, logged before Deplo runs it (architecture §7, §11). */
export function judgeStorageSchema(
  installationId: string,
  target: string,
  check: () => Promise<Refusal | null>,
  mainAction: "install" | "update" = "install",
): Promise<Decision> {
  return judgeDeploOwn(
    installationId,
    STORAGE_SCHEMA,
    mainAction,
    target,
    check,
  );
}

/** Judges deleting an extension's data, on uninstall or for a removed one, logged before the schema is dropped. */
export function judgeStorageDrop(
  installationId: string,
  target: string,
): Promise<Decision> {
  return judgeDeploOwn(installationId, STORAGE_DROP, "uninstall", target);
}

/** Judges a person's change of one setting, logged by its name and never its value. */
export function judgeSettingWrite(
  installationId: string,
  name: string,
): Promise<Decision> {
  return judgeDeploOwn(installationId, SETTINGS_WRITE, "settings", name);
}

/** Judges deleting data no installation is on record for, in an instance run of its own; only an instance admin asks it. */
export function judgeOrphanStorageDrop(
  slug: string,
  target: string,
): Promise<Decision> {
  return judgeDeploOwn(
    null,
    STORAGE_DROP,
    "uninstall",
    target,
    undefined,
    slug,
  );
}

// The resource a click's input names, when its function's permission says which field holds it.
const clickResources = new WeakMap<
  Run,
  { kind: NonNullable<ActionPermission["resource"]>["kind"]; id: string | null }
>();

const actionOf = (
  manifest: Partial<Manifest>,
  run: Run,
): ActionPermission | null => {
  const entry =
    run.fn !== null && Object.hasOwn(manifest.actions ?? {}, run.fn)
      ? manifest.actions![run.fn]
      : null;
  return entry === null ? null : readAction(entry);
};

const reachesInstance = (
  manifest: Partial<Manifest>,
  action: ActionPermission | null,
): boolean =>
  manifest.user_permissions?.find((u) => u.name === action?.permission)
    ?.reach === "instance";

/** Judges the click itself, before the worker runs: filter 3 on the function, logged under its name. Answers who clicked, as the function is told. */
export async function judgeClick(run: Run, input?: unknown): Promise<Caller> {
  const installation = await installationOf(run);
  const manifest = (installation?.manifest ?? {}) as Partial<Manifest>;
  const action = actionOf(manifest, run);
  if (action?.resource) {
    const value = (input as Record<string, unknown> | null)?.[
      action.resource.field
    ];
    clickResources.set(run, {
      kind: action.resource.kind,
      id: typeof value === "string" && value ? value : null,
    });
  }
  const userPermission = action?.permission ?? null;
  const person =
    run.fn === null || run.userId === null
      ? "only a person clicks a function"
      : installation?.status !== "active"
        ? "the installation is not active"
        : await personOf(
            run,
            action,
            run.teamId,
            manifest,
            await staffClick(run, action, installation),
          );
  const reason =
    typeof person === "string"
      ? person
      : functionPermissionProblem(action, person, manifest);
  await getDb()
    .insert(extensionDecisions)
    .values({
      id: newId("extdec"),
      runId: run.id,
      teamId: run.teamId,
      action: run.fn ?? "",
      capability: null,
      userPermission,
      decision: reason ? "deny" : "allow",
      reason,
      target: null,
      createdAt: nowIso(),
    });
  if (reason || typeof person === "string") throw new ExtensionForbidden();
  const userId = run.userId!;
  const [user] = await getDb()
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, userId));
  return {
    userId,
    name: user?.name ?? "",
    permissions: heldPermissions(action, person, manifest),
  };
}

// The extension's own permissions this click could have used: one of reach `resource` on the resource it names.
const heldPermissions = (
  action: ActionPermission | null,
  person: FunctionPerson,
  manifest: Partial<Manifest>,
): string[] =>
  (manifest.user_permissions ?? [])
    .filter(
      ({ name, reach }) =>
        functionPermissionProblem(
          {
            permission: name,
            resource: reach === "resource" ? action?.resource : undefined,
          },
          person,
          manifest,
        ) === null,
    )
    .map((u) => u.name);

// A request that came in on one of the manifest's webhooks.
const WEBHOOK = "webhook";

/** Judges what Deplo is about to hand the extension: a cron that starts, an event, a webhook (architecture §7). */
export async function judgeTrigger(
  run: Run,
  { group, name }: { group: string; name: string },
): Promise<void> {
  const action = {
    schedules: "cron",
    events: `events.subscribe: ${name}`,
    webhooks: WEBHOOK,
  }[group];
  if (action) await judge(run, { action, teamId: run.teamId, target: name });
}

// `abuse.search` and `users.export` stay: who read a customer's data matters afterwards.
const INSTANCE_READS: readonly string[] = [
  "users.read",
  "ip.pool.read",
  "ip.subnets.read",
  "ip.history",
  "instance.teams.read",
  "servers.capacity",
  "usage.read",
  "templates.read",
];

/** Swept after 14 days: an allowed step that changes nothing in Deplo and sends nothing out (architecture §8). */
export const isSuperficial = (action: string, op?: string): boolean =>
  isV1Read(action) ||
  INSTANCE_READS.includes(action) ||
  (isInstanceAction(action) && (op === "read" || op === "list")) ||
  Object.hasOwn(STORAGE_CALLS, action) ||
  action === "ui.toast" ||
  action.startsWith("ui.slot: ") ||
  action === "cron" ||
  action === WEBHOOK ||
  action.startsWith("events.subscribe: ");

/** Answers one action of a run: logs the answer first, then returns a Decision or throws. */
export async function judge(
  run: Run,
  request: {
    action: string;
    teamId: string | null;
    target?: string;
    // What an action that both reads and writes was asked.
    op?: string;
  },
  // Runs only once the filters pass, so a forbidden action learns nothing about its input.
  check?: (installation?: Installation) => Promise<Refusal | null>,
): Promise<Decision> {
  const installation = await installationOf(run);
  const manifest = (installation?.manifest ?? {}) as Partial<Manifest>;
  const instance = isInstanceAction(request.action)
    ? INSTANCE_ACTIONS[request.action]
    : null;
  const capability = isExtensionAction(request.action)
    ? EXTENSION_ACTIONS[request.action].capability
    : (instance?.capability ?? null);
  const action = actionOf(manifest, run);
  const userPermission = action?.permission ?? null;

  // Stopped by a Deplo it does not fit, an extension runs nothing, but the admin still updates, sets and uninstalls it.
  // A removed one's data is the one thing still acted on: the admin deletes it.
  const live =
    installation?.status === "active" ||
    (installation?.status === "incompatible" &&
      DEPLO_OWN.includes(request.action)) ||
    (installation?.status === "removed" && request.action === STORAGE_DROP);
  const destination =
    live && request.action === "net.fetch"
      ? await destinationOf(installation, request.target ?? "")
      : null;
  const staff = live ? await staffClick(run, action, installation) : null;
  const reason =
    run.installationId === null
      ? await orphanProblem(run, request.action)
      : !live
        ? "the installation is not active"
        : ((await actionProblem(run, installation, request, destination)) ??
          (instance && run.userId !== null && !staff
            ? "only a function of reach instance runs an instance action"
            : null) ??
          (await clickProblem(run, action, request.teamId, manifest, staff)));
  const refused = reason
    ? null
    : ((await check?.(installation)) ??
      (capability && request.teamId === null ? NO_TEAM : null));

  await getDb()
    .insert(extensionDecisions)
    .values({
      id: newId("extdec"),
      runId: run.id,
      teamId: request.teamId,
      action: request.action,
      capability: instance?.permission ?? capability,
      userPermission,
      superficial:
        !reason && !refused && isSuperficial(request.action, request.op),
      decision: reason || refused ? "deny" : "allow",
      reason: reason ?? refused?.reason ?? null,
      // A webhook's address is its secret: the log keeps where a fetch went, not the path.
      target:
        (request.action === "net.fetch"
          ? originOf(request.target)
          : request.target) ?? null,
      createdAt: nowIso(),
    });
  if (reason) throw new ExtensionForbidden();
  if (refused) throw new ExtensionRefused(refused.code, refused.message);
  return issue({
    slug: installation?.slug ?? orphanSlugs.get(run)!,
    installationId: run.installationId,
    runId: run.id,
    teamId: request.teamId,
    userId: run.userId,
    capability: capability === INSTANCE ? null : capability,
    instancePermission: instance?.permission ?? null,
    clicker: staff && { id: staff.id, name: staff.name },
    privateToo: destination?.privateToo ?? false,
  });
}

const originOf = (url = ""): string | undefined =>
  URL.canParse(url) ? new URL(url).origin : undefined;

// The declared line a fetch goes out by: a fixed host, a setting whose exact origin an admin typed, or an origin
// approved for the extension of the instance's profile.
async function destinationOf(
  installation: Installation,
  url: string,
): Promise<{ permission: string; privateToo: boolean } | null> {
  const { slug } = installation;
  const manifest = installation.manifest as Partial<Manifest>;
  const set = await storedSettings(slug, manifest.settings);
  const approved =
    manifest.permissions?.includes("net.fetch.approved") &&
    (await profileInstallation(installation))
      ? await approvedDestinations(slug)
      : [];
  const found = fetchDestination(
    manifest.permissions ?? [],
    url,
    Object.fromEntries([...set].map(([name, s]) => [name, s.value])),
    approved.map((d) => d.origin),
  );
  if (!found) return null;
  if ("approved" in found)
    return {
      permission: "net.fetch.approved",
      privateToo: approved.find((d) => d.origin === found.approved)!.private,
    };
  return "host" in found
    ? { permission: `net.fetch: ${found.host}`, privateToo: false }
    : {
        permission: `net.fetch.configurable: ${found.setting}`,
        privateToo: set.get(found.setting)!.allowPrivate,
      };
}

// A run with no installation drops one schema, opened by Deplo for an instance admin, and does nothing else.
async function orphanProblem(run: Run, action: string): Promise<string | null> {
  return action === STORAGE_DROP &&
    deploRuns.get(run) === action &&
    orphanSlugs.has(run) &&
    (await isInstanceAdmin())
    ? null
    : "a run with no installation only drops data for an instance admin";
}

// Filter 1, the extension catalog. Filter 2, enabled teams, passes every team in v1.
async function actionProblem(
  run: Run,
  installation: Installation,
  { action, target }: { action: string; target?: string },
  destination: { permission: string } | null,
): Promise<string | null> {
  const manifest = installation.manifest as Partial<Manifest>;
  if (DEPLO_OWN.includes(action))
    return deploRuns.get(run) === action
      ? null
      : "only Deplo does this, for an admin";
  // Asks for no permission: the manifest's `settings` say what there is to read, and the SDK Host checks the name.
  if (action === "settings.read") return null;
  if (action === WEBHOOK)
    return manifest.webhooks?.some((w) => w.id === target)
      ? null
      : "not declared in the manifest";
  // A storage call is declared by the one of its two permissions it needs, a fetch by its destination's line.
  const permission = Object.hasOwn(STORAGE_CALLS, action)
    ? STORAGE_CALLS[action as keyof typeof STORAGE_CALLS]
    : (destination?.permission ?? action);
  if (!manifest.permissions?.includes(permission))
    return "not declared in the manifest";
  if (isInstanceAction(action)) return profileProblem(installation);
  if (isExtensionAction(action)) {
    if (EXTENSION_ACTIONS[action].capability === INSTANCE)
      return "instance actions wait for instance permissions";
    return null;
  }
  const [name, arg] = permission.split(": ", 2);
  const known =
    arg === undefined
      ? (EXTENSION_ONLY_PERMISSIONS as readonly string[]).includes(name)
      : (PARAMETRIZED_PERMISSIONS as readonly string[]).includes(name);
  return known ? null : "not an extension permission";
}

/** Who clicks, as filter 3 reads them: their effective capabilities and function permissions, and reach. */
export interface FunctionPerson {
  capabilities: readonly Capability[];
  extensionPermissions: readonly string[];
  wholeTeam: boolean;
  instanceAdmin: boolean;
  // A hosting Deplo's staff with no second factor: no function of reach `instance` is theirs to click.
  needsTwoFactor: boolean;
  // Whether their reach covers the resource the click names; left out when nothing names one (the sidebar).
  reachesResource?: boolean;
}

/** Filter 3 on a member: why the function's permission does not let them click it, or null. */
export function functionPermissionProblem(
  action: ActionPermission | null,
  person: FunctionPerson,
  manifest: Partial<Manifest>,
): string | null {
  if (action === null) return "the function is not in the manifest";
  const permission = action.permission;
  if ((NEVER_GRANTED as readonly string[]).includes(permission))
    return "the function's permission is never granted";
  if (permission.startsWith("ext."))
    return extensionPermissionProblem(action, person, manifest);
  if (action.resource) return "a Deplo capability names no resource";
  if (!(ALL_CAPABILITIES as string[]).includes(permission))
    return "the function's permission is unknown";
  if (
    permission !== "view" &&
    !person.capabilities.includes(permission as Capability)
  )
    return "the person lacks the function's permission";
  // A capability a role can hold on part of the team passes only team-wide: never matched to a resource (2026-12-20).
  // `view` is the exception: being a member is enough (extension-permissions.md).
  if (
    permission !== "view" &&
    (NODE_GRANTABLE_CAPABILITIES as string[]).includes(permission) &&
    !person.wholeTeam
  )
    return "the person's role reaches only part of the team";
  return null;
}

function extensionPermissionProblem(
  { permission, resource }: ActionPermission,
  person: FunctionPerson,
  manifest: Partial<Manifest>,
): string | null {
  if (!permission.startsWith(`ext.${manifest.slug}.`))
    return "the function's permission belongs to another extension";
  const declared = manifest.user_permissions?.find(
    (u) => u.name === permission,
  );
  if (!declared) return "the function's permission is not declared";
  if (resource && declared.reach !== "resource")
    return "only a resource permission names a resource";
  // Given person by person from their account, or held by an instance admin (decisions §4i).
  if (declared.reach === "instance") {
    if (person.needsTwoFactor) return "the person has no second factor";
    return person.instanceAdmin ||
      person.extensionPermissions.includes(permission)
      ? null
      : "the person lacks the function's permission";
  }
  if (!person.extensionPermissions.includes(permission))
    return "the person lacks the function's permission";
  if (declared.reach === "resource" && resource)
    return person.reachesResource === false
      ? "the person's reach does not cover the resource"
      : null;
  if (!person.wholeTeam)
    return "the person's role reaches only part of the team";
  return null;
}

/** Whoever clicks a function of reach `instance` of the profile's extension: never asked for a team, only named. */
interface Staff extends Clicker {
  active: boolean;
}

async function staffClick(
  run: Run,
  action: ActionPermission | null,
  installation: Installation | undefined,
): Promise<Staff | null> {
  if (run.userId === null || !installation) return null;
  const manifest = installation.manifest as Partial<Manifest>;
  if (!reachesInstance(manifest, action)) return null;
  return (await profileInstallation(installation))
    ? accountOf(run.userId)
    : null;
}

async function accountOf(id: string): Promise<Staff> {
  const [user] = await getDb()
    .select({
      name: users.name,
      suspended: users.suspended,
      mustChangePassword: users.mustChangePassword,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  return {
    id,
    name: user?.name ?? "",
    active: Boolean(user && !user.suspended && !user.mustChangePassword),
  };
}

// Filter 3, re-read on every call: a person who loses the function's permission stops the run.
async function clickProblem(
  run: Run,
  action: ActionPermission | null,
  teamId: string | null,
  manifest: Partial<Manifest>,
  staff: Staff | null,
): Promise<string | null> {
  if (run.userId === null) return null;
  const person = await personOf(run, action, teamId, manifest, staff);
  return typeof person === "string"
    ? person
    : functionPermissionProblem(action, person, manifest);
}

/** Who clicked, as filter 3 reads them, or why they may click nothing. */
async function personOf(
  run: Run,
  action: ActionPermission | null,
  teamId: string | null,
  manifest: Partial<Manifest>,
  staff: Staff | null,
): Promise<FunctionPerson | string> {
  const { id, active } = staff ?? (await accountOf(run.userId!));
  // The panel asked it once, before the worker ran: storage and a fetch never ask again.
  if (!active) return "the person's account is not active";
  // Neither the click nor the call names a team: the instance area, where the person stays on the request.
  if (staff || (teamId ?? run.teamId) === null) {
    if (!reachesInstance(manifest, action)) return "the function needs a team";
    return {
      capabilities: [],
      extensionPermissions: await userInstanceGrants(id),
      wholeTeam: false,
      instanceAdmin: await storedInstanceAdmin(id),
      needsTwoFactor: await staffNeedsTwoFactor(id),
    };
  }
  const team = teamId ?? run.teamId!;
  try {
    const m = await withoutIdentity(() => membershipFor(id, team));
    if (!m) return "the person is not a member of the team";
    const named = clickResources.get(run);
    return {
      capabilities: m.capabilities,
      extensionPermissions: [
        ...(await memberExtensionGrants(id, team)),
        ...(await userInstanceGrants(id)),
      ],
      wholeTeam: await withoutIdentity(() =>
        memberHoldsTeamWide(id, team, "view"),
      ),
      instanceAdmin: await storedInstanceAdmin(id),
      needsTwoFactor: await staffNeedsTwoFactor(id),
      // A field that is missing or not an id reaches nothing: FORBIDDEN, before any input check (architecture §3).
      reachesResource: action?.resource
        ? Boolean(
            named?.id &&
            (await withoutIdentity(() =>
              memberReachesResource(id, run.teamId!, named.kind, named.id!),
            )),
          )
        : undefined,
    };
  } catch {
    return "the person can't act in the team";
  }
}

/** The Executor: runs a Deplo action under the badge of one Decision, once. */
export function execute<T>(decision: Decision, fn: () => T): T {
  if (!issued.delete(decision)) throw new ExtensionForbidden();
  if (
    decision.installationId === null ||
    (decision.instancePermission === null &&
      (decision.capability === null || decision.teamId === null))
  )
    throw new Error("This decision allows no Deplo action.");
  return runWithIdentity(
    {
      userId: decision.clicker ? undefined : (decision.userId ?? undefined),
      teamId: decision.teamId ?? "",
      extension: {
        slug: decision.slug,
        installationId: decision.installationId,
        runId: decision.runId,
        capability: decision.capability,
        ...(decision.instancePermission && {
          instancePermission: decision.instancePermission,
        }),
        ...(decision.clicker && { clicker: decision.clicker }),
        scope: null,
      },
    },
    fn,
  );
}

/** Spends a Decision for an extension-only call: no badge, only the slug of the extension it judged. */
export function executeOwn<T>(decision: Decision, fn: (slug: string) => T): T {
  if (!issued.delete(decision)) throw new ExtensionForbidden();
  if (decision.capability !== null || decision.instancePermission !== null)
    throw new Error("This decision is for a Deplo action.");
  return fn(decision.slug);
}
