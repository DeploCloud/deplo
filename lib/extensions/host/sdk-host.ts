import "server-only";

import {
  type HostCall,
  hostInputs,
  instanceInputs,
  type Manifest,
  SLOT_SHAPES,
  SLOTS,
  type StorageCall,
  storageInputs,
  type WriteAction,
  writeInputs,
} from "@deplocloud/sdk/manifest";
import { asc } from "drizzle-orm";

import { instanceActor } from "../../auth/request-context";
import { getDb } from "../../db/client";
import { teams } from "../../db/schema/control-plane/identity";
import { UserError } from "../../i18n/user-error";
import { withLinkWait } from "../../infra/agent-client/channel-pool";
import {
  AgentOutdatedError,
  AgentUnreachableError,
  toAgentError,
} from "../../infra/agent-client/errors";
import { membershipFor, teamsForUser } from "../../membership";
import { rateLimit } from "../../security";
import { isInstanceAction } from "../catalog";
import { execute, executeOwn, judge } from "../judge";
import {
  runRead,
  runStorage,
  runWrite,
  storageRefusal,
  storageTurn,
  type StorageRead,
  V1Error,
} from "./executor";
import { runInstance } from "./executor-instance";
import { runOwn, type Toast } from "./executor-own";
import { CALLS_PER_RUN, type CallReply, OVER_CALLS } from "./protocol";
import { teamOfResource } from "./resource-team";
import { isV1Read, notFound, V1_READS } from "./v1";
import {
  type Installation,
  installationOf,
  profileInstallation,
} from "../judge/installation";
import { ExtensionRefused, isNoTeam, type Refusal } from "../judge/refusal";
import type { Run } from "../judge/run";

export const CALLS_PER_MINUTE = 600;
// The profile's own extension answers every customer of the instance (decision 2026-12-25).
export const PROFILE_CALLS_PER_MINUTE = 6000;

/** One worker execution, as the SDK Host sees it: its run and the calls it made. */
export interface CallContext {
  run: Run;
  manifest: Manifest;
  calls: number;
  // What the worker said to the person whose click this is, in order.
  toasts: Toast[];
  // What its storage calls read, against the limit of a run.
  read?: StorageRead;
  // The bytes of input its calls sent, against the limit of a run.
  sent?: number;
}

const TOASTS_PER_RUN = 5;
export const RUN_INPUT_MB = 64;

// What a call on no Deplo resource is refused for besides its schema.
function ownRefusal(
  ctx: CallContext,
  call: HostCall,
  input: Record<string, unknown>,
): Refusal | null {
  if (
    call === "settings.read" &&
    !Object.hasOwn(ctx.manifest.settings ?? {}, input.name as string)
  )
    return refusal("BAD_INPUT", "not one of the manifest's settings");
  if (call !== "ui.toast") return null;
  if (ctx.run.userId === null)
    return refusal("BAD_INPUT", "there is no person to show a toast to");
  return ctx.toasts.length >= TOASTS_PER_RUN
    ? refusal("RATE_LIMITED", `over ${TOASTS_PER_RUN} toasts in one run`)
    : null;
}

const parse = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

const field = (input: unknown, key: string): string | null => {
  const v = (input as Record<string, unknown> | null)?.[key];
  return typeof v === "string" ? v : null;
};

/** The one resource a `ui.slot` call draws on. */
const slotTarget = (input: unknown): string | undefined => {
  const slot = SLOTS.find((s) => s === field(input, "slot"));
  const on = slot && SLOT_SHAPES[slot].on;
  return (on && field(input, on)) ?? undefined;
};

const isProfileRun = async (run: Run): Promise<boolean> => {
  const installation = await installationOf(run);
  return installation !== undefined && profileInstallation(installation);
};

// The teams the person can act in: one that asks a second factor they lack is left out, not a no to the whole list.
async function ownTeams(userId: string): Promise<string[]> {
  const mine = await Promise.all(
    (await teamsForUser(userId)).map(async ({ id }) =>
      (await membershipFor(userId, id).catch(() => null)) ? [id] : [],
    ),
  );
  return mine.flat();
}

// The team a call lands in: its app's or database's, the one it names, the click's, its other resource's, or, for a
// list, the person's own on a click and every one alone or for staff. Null when nothing says one: the Judge refuses it.
async function teamsFor(
  run: Run,
  action: string,
  input: unknown,
  fanOut: boolean,
): Promise<(string | null)[]> {
  const named = field(input, "teamId") ?? run.teamId;
  if (field(input, "appId") || field(input, "databaseId"))
    return [(await teamOfResource(action, input)) ?? named];
  if (named) return [named];
  if (!fanOut) return [await teamOfResource(action, input)];
  if (run.userId !== null && !(await isProfileRun(run)))
    return ownTeams(run.userId);
  const all = await getDb()
    .select({ id: teams.id })
    .from(teams)
    .orderBy(asc(teams.createdAt), asc(teams.id));
  return all.map((t) => t.id);
}

// An instance action lands where its input says, never in the team the click came from.
const instanceTeam = async (
  action: string,
  input: unknown,
): Promise<string | null> =>
  field(input, "teamId") ??
  (field(input, "appId") ? await teamOfResource(action, input) : null);

// What the log names, the most telling first; the team has its own column.
const INSTANCE_TARGETS = [
  "address",
  "ip",
  "userId",
  "ownerUserId",
  "appId",
  "assignmentId",
  "origin",
  "templateSlug",
  "serverId",
];

const refusal = (
  code: Refusal["code"],
  reason: string,
  message = reason,
): Refusal => ({ code, reason, message });

function reply(e: unknown): CallReply {
  if (e instanceof ExtensionRefused)
    return { ok: false, code: e.code, message: e.message, refusal: true };
  if (e instanceof V1Error)
    return { ok: false, code: e.code, message: e.message, refusal: false };
  // The server is off, updating, or could not do it now: the same call is right later.
  if (
    toAgentError(e) instanceof AgentUnreachableError ||
    e instanceof AgentOutdatedError ||
    (e instanceof UserError &&
      /(^|\.)(bindFailed|domainNotApplied|notApplied)$/.test(e.key))
  )
    return {
      ok: false,
      code: "UNAVAILABLE",
      message:
        e instanceof UserError ? e.message : "The server did not answer.",
      refusal: false,
    };
  // Deplo's own check said no under the badge: the second lock (ADR-0053 §6).
  if (
    e instanceof UserError &&
    /(^|\.)(auth|access)\.|\.partialAccess$/.test(e.key)
  )
    return {
      ok: false,
      code: "FORBIDDEN",
      message: "FORBIDDEN",
      refusal: true,
    };
  // What the person cannot see answers like what does not exist.
  if (e instanceof UserError && /(^n|\.n|N)otFound$/.test(e.key))
    return { ok: false, code: "NOT_FOUND", message: e.message, refusal: false };
  if (e instanceof UserError && /\.nameTaken$/.test(e.key))
    return { ok: false, code: "CONFLICT", message: e.message, refusal: false };
  if (e instanceof UserError)
    return { ok: false, code: "BAD_INPUT", message: e.message, refusal: false };
  console.error("[extensions] a call failed:", e);
  return {
    ok: false,
    code: "INTERNAL",
    message: "Deplo could not answer.",
    refusal: false,
  };
}

// A run is 10 seconds: one server off the network must not take them all.
const LINK_WAIT_MS = 2_000;

/** One `__deplo.call`: Resolver, Judge, rate, input, Executor, then the v1 answer. */
export const hostCall = (...args: Parameters<typeof answer>) =>
  withLinkWait(LINK_WAIT_MS, () => answer(...args));

async function answer(
  ctx: CallContext,
  action: string,
  rawInput: string,
): Promise<CallReply> {
  // The first refusal past the limit is judged and logged; a loop's next ones are not.
  const nth = ++ctx.calls;
  if (nth > CALLS_PER_RUN + 1)
    return {
      ok: false,
      code: "RATE_LIMITED",
      message: OVER_CALLS,
      refusal: true,
    };
  ctx.sent = (ctx.sent ?? 0) + Buffer.byteLength(rawInput);
  const tooMuch = ctx.sent > RUN_INPUT_MB * 1024 * 1024;
  const input = tooMuch ? undefined : parse(rawInput);
  // The Resolver, by name only: v1 names its reads and writes as the catalog does; anything else is judged as it is.
  const read = isV1Read(action) ? V1_READS[action] : null;
  const storage = Object.hasOwn(storageInputs, action)
    ? (action as StorageCall)
    : null;
  const write = Object.hasOwn(writeInputs, action)
    ? (action as WriteAction)
    : null;
  const own = Object.hasOwn(hostInputs, action) ? (action as HostCall) : null;
  const instance = isInstanceAction(action) ? action : null;
  const schema =
    read?.input ??
    (own && hostInputs[own]) ??
    (storage && storageInputs[storage]) ??
    (write && writeInputs[write]) ??
    (instance && instanceInputs[instance]);
  let parsed: Record<string, unknown> = {};
  let checked: Promise<Refusal | null> | null = null;
  // Once per call, however many teams a list reaches.
  const check = (installation?: Installation) =>
    (checked ??= (async () => {
      if (nth > CALLS_PER_RUN) return refusal("RATE_LIMITED", OVER_CALLS);
      const profile =
        installation !== undefined && (await profileInstallation(installation));
      const perMinute = profile ? PROFILE_CALLS_PER_MINUTE : CALLS_PER_MINUTE;
      const minute = await rateLimit(`extension:${ctx.run.installationId}`, {
        limit: perMinute,
        windowMs: 60_000,
      });
      if (!minute.ok)
        return refusal("RATE_LIMITED", `over ${perMinute} calls a minute`);
      if (tooMuch)
        return refusal("BAD_INPUT", `over ${RUN_INPUT_MB} MB sent in one run`);
      if (!schema)
        return refusal(
          "UNAVAILABLE",
          "not supported yet",
          `${action} is not supported yet.`,
        );
      const p = schema.safeParse(input);
      if (!p.success)
        return refusal(
          "BAD_INPUT",
          "the input does not match the schema",
          p.error.issues[0]?.message ?? "The input does not match.",
        );
      parsed = p.data as Record<string, unknown>;
      if (own) return ownRefusal(ctx, own, parsed);
      if (
        action === "destinations.approve" &&
        parsed.op === "approve" &&
        ctx.run.userId === null
      )
        return refusal(
          "BAD_INPUT",
          "only a person's click approves an address",
        );
      // A worker's run always has its installation: only Deplo's own drop runs without one.
      return storage
        ? storageRefusal(ctx.run.installationId!, storage, parsed, profile)
        : null;
    })());

  try {
    // One storage per installation: a cron and a click reach the same data, with or without a team.
    if (storage)
      return await storageTurn<CallReply>(
        ctx.run.installationId,
        nth,
        async () => {
          const decision = await judge(
            ctx.run,
            { action, teamId: ctx.run.teamId },
            check,
          );
          return {
            ok: true,
            value: await executeOwn(decision, (slug) =>
              runStorage(storage, parsed, slug, (ctx.read ??= { bytes: 0 })),
            ),
          };
        },
      );
    if (own) {
      const decision = await judge(
        ctx.run,
        own === "ui.slot"
          ? {
              // Declared slot by slot, as an event is.
              action: `ui.slot: ${field(input, "slot")}`,
              teamId: (await teamOfResource(action, input)) ?? ctx.run.teamId,
              target: slotTarget(input),
            }
          : {
              action,
              teamId: ctx.run.teamId,
              // A fetch is judged by its URL.
              target:
                field(input, own === "net.fetch" ? "url" : "name") ?? undefined,
            },
        check,
      );
      return {
        ok: true,
        value: await executeOwn(decision, (slug) =>
          runOwn(own, parsed, {
            slug,
            installationId: ctx.run.installationId!,
            userId: decision.clicker ? null : decision.userId,
            teamId: decision.clicker ? null : ctx.run.teamId,
            manifest: ctx.manifest,
            privateToo: decision.privateToo,
            toasts: ctx.toasts,
          }),
        ),
      };
    }
    if (instance) {
      const target = INSTANCE_TARGETS.map((key) => field(input, key)).find(
        Boolean,
      );
      const decision = await judge(
        ctx.run,
        {
          action,
          teamId: await instanceTeam(action, input),
          target: target ?? undefined,
          op: field(input, "op") ?? undefined,
        },
        check,
      );
      return {
        ok: true,
        value: await execute(decision, () =>
          runInstance(instance, parsed, {
            actor: instanceActor(decision),
            userId: decision.userId,
            slug: decision.slug,
          }),
        ),
      };
    }
    const target =
      field(input, "appId") ??
      field(input, "databaseId") ??
      field(input, "id") ??
      field(input, "projectId") ??
      field(input, "deploymentId") ??
      field(input, "runId") ??
      field(input, "scheduleId") ??
      undefined;
    const results: unknown[] = [];
    for (const teamId of await teamsFor(
      ctx.run,
      action,
      input,
      read?.list ?? false,
    )) {
      const decision = await judge(ctx.run, { action, teamId, target }, check);
      results.push(
        await execute(decision, () =>
          write
            ? runWrite(write, parsed)
            : runRead(action as never, parsed, teamId!),
        ),
      );
    }
    if (!read?.list) return { ok: true, value: results[0] ?? null };
    const seen = new Set<string>();
    let rows = (results as { id?: string; createdAt?: string }[][])
      .flat()
      .filter((r) => !r.id || (!seen.has(r.id) && seen.add(r.id)));
    if (action === "activity.read")
      rows = rows.sort((a, b) => (a.createdAt! < b.createdAt! ? 1 : -1));
    if (read.paged) {
      const { limit, offset } = parsed as { limit: number; offset: number };
      rows = rows.slice(offset, offset + limit);
    }
    return { ok: true, value: rows };
  } catch (e) {
    // Judged and logged as any call with no team: only the answer says what is missing.
    const gone = field(input, "appId")
      ? "App"
      : field(input, "databaseId") && "database";
    return reply(gone && isNoTeam(e) ? notFound(gone) : e);
  }
}
