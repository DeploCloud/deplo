import "server-only";

import {
  type StorageCall,
  storageInputs,
  type WriteAction,
  writeInputs,
} from "@deplocloud/sdk/manifest";
import { asc, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps } from "../../db/schema/control-plane/apps";
import { databases } from "../../db/schema/control-plane/databases";
import { teams } from "../../db/schema/control-plane/identity";
import { UserError } from "../../i18n/user-error";
import { rateLimit } from "../../security";
import {
  ExtensionRefused,
  execute,
  executeOwn,
  judge,
  type Refusal,
  type Run,
} from "../judge";
import {
  runRead,
  runStorage,
  runWrite,
  storageRefusal,
  V1Error,
} from "./executor";
import type { CallReply } from "./protocol";
import { isV1Read, V1_READS } from "./v1";

export const CALLS_PER_RUN = 100;
export const CALLS_PER_MINUTE = 600;

/** One worker execution, as the SDK Host sees it: its run and the calls it made. */
export interface CallContext {
  run: Run;
  calls: number;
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

// The team a call lands in: its resource's, the one it names, the click's, or every team for a list alone.
async function teamsFor(
  run: Run,
  input: unknown,
  fanOut: boolean,
): Promise<(string | null)[]> {
  const appId = field(input, "appId");
  const databaseId = field(input, "databaseId");
  if (appId || databaseId) {
    const [row] = appId
      ? await getDb()
          .select({ teamId: apps.teamId })
          .from(apps)
          .where(eq(apps.id, appId))
      : await getDb()
          .select({ teamId: databases.teamId })
          .from(databases)
          .where(eq(databases.id, databaseId!));
    return [row?.teamId ?? run.teamId];
  }
  const named = field(input, "teamId") ?? run.teamId;
  if (named || !fanOut) return [named];
  const all = await getDb()
    .select({ id: teams.id })
    .from(teams)
    .orderBy(asc(teams.createdAt), asc(teams.id));
  return all.map((t) => t.id);
}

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

/** One `__deplo.call`: Resolver, Judge, rate, input, Executor, then the v1 answer. */
export async function hostCall(
  ctx: CallContext,
  action: string,
  rawInput: string,
): Promise<CallReply> {
  ctx.calls++;
  const input = parse(rawInput);
  // The Resolver, by name only: v1 names its reads and writes as the catalog does; anything else is judged as it is.
  const read = isV1Read(action) ? V1_READS[action] : null;
  const storage = Object.hasOwn(storageInputs, action)
    ? (action as StorageCall)
    : null;
  const write = Object.hasOwn(writeInputs, action)
    ? (action as WriteAction)
    : null;
  const schema =
    read?.input ??
    (storage && storageInputs[storage]) ??
    (write && writeInputs[write]);
  let parsed: Record<string, unknown> = {};
  let checked: Promise<Refusal | null> | null = null;
  // Once per call, however many teams a list reaches.
  const check = () =>
    (checked ??= (async () => {
      if (ctx.calls > CALLS_PER_RUN)
        return refusal(
          "RATE_LIMITED",
          `over ${CALLS_PER_RUN} calls in one run`,
        );
      const minute = await rateLimit(`extension:${ctx.run.installationId}`, {
        limit: CALLS_PER_MINUTE,
        windowMs: 60_000,
      });
      if (!minute.ok)
        return refusal(
          "RATE_LIMITED",
          `over ${CALLS_PER_MINUTE} calls a minute`,
        );
      if (!schema)
        return refusal(
          "UNAVAILABLE",
          "not supported yet",
          `${action} is not supported yet.`,
        );
      // Until the writes alone land (EXT-29), a write needs the person of a click.
      if (write && ctx.run.userId === null)
        return refusal(
          "UNAVAILABLE",
          "writes without a person are not available yet",
          `${action} without a person is not available yet.`,
        );
      const p = schema.safeParse(input);
      if (!p.success)
        return refusal(
          "BAD_INPUT",
          "the input does not match the schema",
          p.error.issues[0]?.message ?? "The input does not match.",
        );
      parsed = p.data as Record<string, unknown>;
      // A worker's run always has its installation: only Deplo's own drop runs without one.
      return storage
        ? storageRefusal(ctx.run.installationId!, storage, parsed)
        : null;
    })());

  try {
    // One storage per installation: a cron and a click reach the same data, with or without a team.
    if (storage) {
      const decision = await judge(
        ctx.run,
        { action, teamId: ctx.run.teamId },
        check,
      );
      return {
        ok: true,
        value: await executeOwn(decision, (slug) =>
          runStorage(storage, parsed, slug),
        ),
      };
    }
    // A fetch is judged by the host of its URL.
    const target =
      field(input, "appId") ??
      field(input, "databaseId") ??
      field(input, "id") ??
      field(input, "projectId") ??
      field(input, "deploymentId") ??
      field(input, "runId") ??
      field(input, "url") ??
      undefined;
    const results: unknown[] = [];
    for (const teamId of await teamsFor(ctx.run, input, read?.list ?? false)) {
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
    return reply(e);
  }
}
