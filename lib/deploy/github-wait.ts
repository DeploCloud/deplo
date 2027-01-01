import "server-only";

import { and, count, eq, gt, ne, sql } from "drizzle-orm";

import { recordActivity } from "../data/activity";
import { activityText } from "../i18n/activity-text";
import { getDb } from "../db/client";
import { deployments as deploymentsTable } from "../db/schema/control-plane/deployments";
import { GithubLimitedError, limitReason, RAW } from "../github/limit";
import {
  log,
  setDeployState,
  type DeployTarget,
} from "./build/deployment-state";
import { userError } from "../i18n/user-error";

// git's own words when GitHub turns a clone away for coming too often.
const CLONE_LIMITED =
  /unable to access '[^']*github\.com[^']*': The requested URL returned error: 429/;

const BACKOFF_MIN = [1, 5, 15, 30, 60];
export const MAX_WAITING = 20;

/** A clone GitHub refused for coming too often: the deploy waits longer each time. */
export class GithubCloneLimitedError extends Error {
  constructor() {
    super(userError("integrations.access.cloneLimited").message);
    this.name = "GithubCloneLimitedError";
  }
}

export const cloneWasLimited = (line: string) => CLONE_LIMITED.test(line);

/** A queued deploy the queue may start now: not one still waiting for GitHub. */
export const waitOver = sql`(${deploymentsTable.waitUntil} is null or ${deploymentsTable.waitUntil} <= now())`;

const inMinutes = (until: string) => {
  const m = Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 60_000));
  return `${m} minute${m === 1 ? "" : "s"}`;
};

/** Puts a deploy GitHub held up back in the queue until it lets it through; false when it cannot wait. */
export async function waitForGithub(
  depId: string,
  target: DeployTarget,
  e: unknown,
): Promise<boolean> {
  if (!(
    e instanceof GithubLimitedError || e instanceof GithubCloneLimitedError
  ))
    return false;
  const bucket = e instanceof GithubLimitedError ? e.bucket : RAW;
  const db = getDb();
  const [row] = await db
    .select({
      waits: deploymentsTable.waitCount,
      deployKey: deploymentsTable.deployKey,
      seq: deploymentsTable.seq,
    })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.id, depId))
    .limit(1);
  const waits = row?.waits ?? 0;
  if (waits >= BACKOFF_MIN.length) {
    log(depId, "error", `GitHub held this deploy up ${waits} times in a row.`);
    return false;
  }
  const [{ n }] = await db
    .select({ n: count() })
    .from(deploymentsTable)
    .where(
      and(
        eq(deploymentsTable.status, "queued"),
        eq(deploymentsTable.waitBucket, bucket),
        gt(deploymentsTable.waitUntil, sql`now()`),
        ne(deploymentsTable.id, depId),
      ),
    );
  if (n >= MAX_WAITING) {
    log(
      depId,
      "error",
      `${MAX_WAITING} deploys are already waiting for GitHub. This one was not queued.`,
    );
    return false;
  }
  const until =
    e instanceof GithubLimitedError
      ? e.until
      : new Date(Date.now() + BACKOFF_MIN[waits]! * 60_000).toISOString();
  // A newer deploy of the same app is next: run after it, this one would put the older version back.
  const [newer] = await db
    .select({ id: deploymentsTable.id })
    .from(deploymentsTable)
    .where(
      and(
        eq(deploymentsTable.appId, target.appId),
        eq(deploymentsTable.status, "queued"),
        eq(deploymentsTable.deployKey, row?.deployKey ?? ""),
        gt(deploymentsTable.seq, row?.seq ?? 0),
      ),
    )
    .limit(1);
  const requeued = await db
    .update(deploymentsTable)
    .set({
      status: newer ? "canceled" : "queued",
      startedAt: null,
      waitUntil: until,
      waitReason:
        e instanceof GithubLimitedError ? limitReason(bucket) : e.message,
      waitBucket: bucket,
      waitCount: waits + 1,
    })
    .where(
      and(
        eq(deploymentsTable.id, depId),
        eq(deploymentsTable.status, "building"),
      ),
    )
    .returning({ id: deploymentsTable.id });
  // Stopped meanwhile: the cancel already settled it, and the wait went with the row.
  if (requeued.length === 0) return true;
  await setDeployState(target, { status: "queued" });
  if (newer) {
    log(
      depId,
      "warn",
      `${e.message} A newer deploy is already queued, so this one was canceled.`,
    );
    return true;
  }
  const next =
    e instanceof GithubLimitedError
      ? "starts by itself when it resets"
      : `tries again by itself in ${inMinutes(until)}`;
  log(
    depId,
    "warn",
    `${e.message} This deploy waits in the queue and ${next}.`,
  );
  if (waits === 0)
    await recordActivity(
      "deployment",
      activityText("deploy.waitingGithub", { app: target.name }),
      "Deplo",
      target.appId,
      target.teamId,
    );
  return true;
}
