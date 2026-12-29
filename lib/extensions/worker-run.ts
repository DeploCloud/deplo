import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Caller, Manifest } from "@deplocloud/sdk/manifest";
import { and, eq, gt, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";

import { PRODUCT } from "../branding/current";
import { recordActivity } from "../data/activity";
import { betaFeatureOn } from "../data/beta-features/settings";
import { withKeyedLock } from "../data/keyed-mutex";
import { isSuspended } from "../data/team-lifecycle/bounds";
import { getDb, type DbTx } from "../db/client";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { publishTeamChanged } from "../graphql/pubsub";
import { activityText } from "../i18n/activity-text";
import { userError, type UserError } from "../i18n/user-error";
import { nowIso } from "../ids";
import { teamsForUser } from "../membership";
import { dispatchInstanceAlert } from "../notify/dispatch";
import { localized } from "../notify/text";
import { rateLimit } from "../security";
import { isPaused, isPublicRun, recordFailure, recordSuccess } from "./breaker";
import { installationDir } from "./files";
import {
  admit,
  executeInHost,
  isRunning,
  startHost,
  stopHost,
} from "./host/process";
import type { Toast } from "./host/executor-own";
import type { ErrorCode, Failure, Group, Outcome } from "./host/protocol";
import { hostCall, type CallContext } from "./host/sdk-host";
import { judgeClick, judgeTrigger } from "./judge";
import { openRun, type Trigger } from "./judge/run";

// extension-package.md §4: 32 MB unless the manifest says (64 at most), and 10 s for one run.
const DEFAULT_MEMORY_MB = 32;
export const DEFAULT_TIMEOUT_MS = 10_000;

const skipped = (
  message: string,
  code: ErrorCode = "UNAVAILABLE",
): Outcome => ({ ok: false, failure: null, message, code });

/** What a person reads when their click is refused before it runs; the log keeps which check said no. */
export async function clickRefusal(
  userId: string,
  teamId: string | null,
): Promise<UserError> {
  if (teamId) {
    if (!(await teamsForUser(userId)).some((t) => t.id === teamId))
      return userError("access.notMember");
    if (await isSuspended(teamId)) return userError("teams.suspended.readOnly");
  }
  return userError("instance.extensions.noPermission");
}

const paused = (row: { pausedUntil: string | null }) => ({
  ...skipped(userError("instance.extensions.paused").localized),
  pausedUntil: row.pausedUntil!,
});

type RunArgs = [
  installationId: string,
  target: { group: Group; name: string },
  opts: {
    trigger: Trigger;
    teamId?: string | null;
    userId?: string;
    input?: unknown;
  },
];
type RunOutcome = Outcome & { toasts?: Toast[]; pausedUntil?: string };

/** Runs one export of an installation's worker: one run in the log, a fresh VM, and its outcome on the breaker. */
export async function runWorker(...args: RunArgs): Promise<RunOutcome> {
  const [installationId, target, { trigger }] = args;
  // Before the first await: whoever asked `isBusy` right before is let in.
  const over = admit(installationId, trigger);
  if (!over) {
    if (trigger === "event" || trigger === "cron")
      console.error(
        `[extensions] ${installationId} is busy: ${target.group}.${target.name} did not run`,
      );
    return skipped(
      userError("instance.extensions.busy").localized,
      "RATE_LIMITED",
    );
  }
  try {
    return await runAdmitted(...args);
  } finally {
    over();
  }
}

async function runAdmitted(
  ...[installationId, target, opts]: RunArgs
): Promise<RunOutcome> {
  const [row] = await getDb()
    .select()
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, installationId));
  const manifest = row?.manifest as Manifest | undefined;
  if (!row || row.status !== "active" || !manifest?.worker)
    return skipped(userError("instance.extensions.off").localized);
  if (!(await betaFeatureOn("extensions")))
    return skipped(userError("instance.extensions.off").localized);
  if (isPaused(row)) return paused(row);
  const click = opts.trigger === "ui";
  if (click && !Object.hasOwn(manifest.actions ?? {}, target.name))
    return skipped(
      `The extension has no function ${target.name}.`,
      "NOT_FOUND",
    );

  const run = await openRun({
    installationId,
    trigger: opts.trigger,
    teamId: opts.teamId ?? null,
    mainAction: target.name,
    userId: opts.userId,
  });
  const toasts: Toast[] = [];
  const stranger = isPublicRun(manifest, {
    trigger: opts.trigger,
    name: target.name,
  });
  // When this run's failure is on the breaker: the pause it brought, or null.
  let counted: Promise<string | null> = Promise.resolve(null);
  const count = async (failure: Failure, message: string) => {
    await getDb()
      .update(extensionRuns)
      .set({ failure, error: message.slice(0, 1_000) })
      .where(eq(extensionRuns.id, run.id));
    return stranger ? null : recordFailure(installationId);
  };
  let outcome: Outcome;
  let switched = false;
  try {
    // Waits out an update switching version; one that switched meanwhile runs again on the new version.
    // The runs that wait share one connection: the pool is the panel's too.
    const [now] = await withKeyedLock(
      `extension-version:${installationId}`,
      async () =>
        getDb()
          .select({ version: extensionInstallations.version })
          .from(extensionInstallations)
          .where(eq(extensionInstallations.id, installationId))
          .for("share"),
    );
    if (now?.version !== row.version) {
      await getDb().delete(extensionRuns).where(eq(extensionRuns.id, run.id));
      return runAdmitted(installationId, target, opts);
    }
    let caller: Caller | undefined;
    try {
      if (click) caller = await judgeClick(run, opts.input);
      else await judgeTrigger(run, target);
    } catch {
      const { localized: message } = run.userId
        ? await clickRefusal(run.userId, run.teamId)
        : { localized: "FORBIDDEN" };
      return skipped(message, "FORBIDDEN");
    }
    const ctx: CallContext = { run, manifest, calls: 0, toasts };
    const onCall = (action: string, input: string) =>
      hostCall(ctx, action, input);
    // checkPackage kept the entry inside worker/ when it installed the package.
    const entry = join(installationDir(installationId), manifest.worker.entry);
    outcome = await executeInHost({
      slug: row.slug,
      group: target.group,
      name: target.name,
      input: opts.input ?? null,
      caller,
      timeoutMs: manifest.worker.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      memoryLimitMb: manifest.worker.memoryLimitMb ?? DEFAULT_MEMORY_MB,
      // A call arrives in the context of whoever started the host: a click is judged on its own sign-in.
      onCall: click ? AsyncLocalStorage.bind(onCall) : onCall,
      // Bound for the language of who clicked.
      turn: AsyncLocalStorage.bind(async () => {
        const [at] = await getDb()
          .select({
            pausedUntil: extensionInstallations.pausedUntil,
            status: extensionInstallations.status,
            version: extensionInstallations.version,
          })
          .from(extensionInstallations)
          .where(eq(extensionInstallations.id, installationId))
          .for("share");
        // An update or an uninstall may have passed while it waited behind the others.
        switched = at?.status === "active" && at.version !== row.version;
        if (at?.status !== "active" || switched)
          return skipped(userError("instance.extensions.off").localized);
        return isPaused(at) ? paused(at) : readFile(entry, "utf8");
      }),
      ended: (o) => {
        if (!o.ok && o.failure) counted = count(o.failure, o.message);
        return counted;
      },
    });
  } finally {
    await getDb()
      .update(extensionRuns)
      .set({ finishedAt: nowIso() })
      .where(eq(extensionRuns.id, run.id));
  }
  if (switched) return runAdmitted(installationId, target, opts);
  const touched = await getDb()
    .selectDistinct({ teamId: extensionDecisions.teamId })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.runId, run.id));
  for (const { teamId } of touched)
    if (teamId) publishTeamChanged(teamId, "extension", run.userId);
  if (outcome.ok) {
    if (!stranger) await recordSuccess(installationId);
  } else if (outcome.failure) {
    const until = await counted;
    console.error(
      `[extension:${row.slug}] ${target.group}.${target.name} failed (${outcome.failure}): ${outcome.message}`,
    );
    // No pause stops a stranger's failures, so they get one row an hour.
    const told =
      !stranger ||
      (
        await rateLimit(`extension-failed:${installationId}`, {
          limit: 1,
          windowMs: 3_600_000,
        })
      ).ok;
    if (told)
      await recordActivity(
        "instance",
        activityText("instance.extensionFailed", {
          name: manifest.name,
          error: outcome.message,
        }),
        PRODUCT,
      );
    if (until) {
      await recordActivity(
        "instance",
        activityText("instance.extensionPaused", { name: manifest.name }),
        PRODUCT,
      );
      dispatchInstanceAlert({
        key: "extension_paused",
        ...localized((t) => ({
          title: t("extensions.paused.title", { name: manifest.name }),
          body: t("extensions.paused.body"),
        })),
        path: "/settings/extensions",
      });
    }
  }
  return toasts.length ? { ...outcome, toasts } : outcome;
}

/** Whether a host is needed: beta features on and an active installation with a worker. */
async function hostNeeded(): Promise<boolean> {
  if (!(await betaFeatureOn("extensions"))) return false;
  const [row] = await getDb()
    .select({ id: extensionInstallations.id })
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.status, "active"),
        isNotNull(sql`${extensionInstallations.manifest} -> 'worker'`),
      ),
    )
    .limit(1);
  return !!row;
}

/** Starts the Extension Host when something needs it and stops it when nothing does. */
export async function reconcileHost(): Promise<boolean> {
  const needed = await hostNeeded();
  if (needed) startHost();
  else stopHost();
  return needed;
}

/** Waits for the installation's worker runs still going, at most its worker timeout: a run older than that is over, or still queued. */
export async function waitForRuns(
  tx: DbTx,
  installationId: string,
  manifest: Manifest,
  pollMs = 100,
): Promise<void> {
  if (!manifest.worker) return;
  const timeoutMs = manifest.worker.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // A run opened from here on waits for the update, never the update for it.
  const begun = nowIso();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const since = new Date(Date.now() - timeoutMs).toISOString();
    const [going] = await tx
      .select({ id: extensionRuns.id })
      .from(extensionRuns)
      .where(
        and(
          eq(extensionRuns.installationId, installationId),
          ne(extensionRuns.trigger, "install"),
          isNull(extensionRuns.finishedAt),
          gt(extensionRuns.startedAt, since),
          lte(extensionRuns.startedAt, begun),
        ),
      )
      .limit(1);
    if (!going && !isRunning(manifest.slug)) return;
    if (Date.now() >= deadline) return;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
