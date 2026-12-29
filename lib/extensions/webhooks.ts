import "server-only";

import { createHmac } from "node:crypto";

import {
  type Manifest,
  type WebhookAnswer,
  webhookAnswer,
  type WebhookRequest,
} from "@deplocloud/sdk/manifest";
import { and, eq, type SQL } from "drizzle-orm";

import { constantTimeEquals, deriveKey } from "../crypto";
import { getDb } from "../db/client";
import { extensionInstallations } from "../db/schema/control-plane/extensions";
import { clientKeyAddress } from "../host-address";
import { rateLimit, rateLimitSpent } from "../security";
import { isPaused } from "./breaker";
import { isBusy } from "./host/process";
import { DEFAULT_TIMEOUT_MS, runWorker } from "./worker-run";
import { profileInstallation } from "./judge/installation";

export const REQUESTS_PER_MINUTE = 120;
export const PUBLIC_REQUESTS_PER_MINUTE = 1200;
// `401` answers to one address before it waits out the minute without a worker.
export const PUBLIC_REFUSALS_PER_MINUTE = 20;
// One address, whatever the worker answers it.
export const PUBLIC_IP_REQUESTS_PER_MINUTE = 600;
// Runs one address may have queued or going at once: a single worker runs at a time, for every extension.
export const PUBLIC_IP_WAITING = 10;

// Derived, so nothing is stored: a new installation, or another DEPLO_SECRET, is a new address.
const secretOf = (installationId: string, id: string) =>
  createHmac("sha256", deriveKey("extension-webhook"))
    .update(`${installationId}:${id}`)
    .digest("base64url");

/** The secret address of a webhook, under the panel's own: whoever has it can call the extension. */
export const webhookPath = (installationId: string, id: string) =>
  `/api/extensions/${installationId}/hooks/${id}/${secretOf(installationId, id)}`;

export const isWebhookSecret = (
  installationId: string,
  id: string,
  secret: string,
) => constantTimeEquals(secret, secretOf(installationId, id));

/** The address of a public webhook: no secret in it, the extension's worker checks who calls. */
export const publicWebhookPath = (slug: string, id: string) =>
  `/api/extensions/${slug}/hooks/${id}`;

// Public webhook runs not over yet, by caller: in this process, like the queue they wait in.
const waiting = new Map<string, number>();

type Installation = typeof extensionInstallations.$inferSelect;

async function activeInstallation(by: SQL): Promise<Installation | undefined> {
  const [row] = await getDb()
    .select()
    .from(extensionInstallations)
    .where(and(by, eq(extensionInstallations.status, "active")));
  return row;
}

// Only the profile's own extension has a public address, whatever the manifest on the row says.
async function declaredWebhook(
  row: Installation | undefined,
  id: string,
  isPublic: boolean,
) {
  const hook = (row?.manifest as Manifest | undefined)?.webhooks?.find(
    (w) => w.id === id,
  );
  if (!row || !hook) return null;
  return !isPublic || (hook.public && (await profileInstallation(row)))
    ? hook
    : null;
}

/** The installation behind a public webhook's address, or null. */
export async function publicWebhook(
  slug: string,
  id: string,
): Promise<string | null> {
  const row = await activeInstallation(eq(extensionInstallations.slug, slug));
  return (await declaredWebhook(row, id, true)) ? row!.id : null;
}

export type WebhookResult =
  | { kind: "accepted" | "unknown" }
  | { kind: "paused" | "limited"; retryAfterSec: number }
  | { kind: "answer"; answer: WebhookAnswer }
  // The worker failed or answered something Deplo does not send on.
  | { kind: "failed" }
  // The caller stopped waiting; the run goes on.
  | { kind: "timeout" };

const pausedUntil = (at: string): WebhookResult => ({
  kind: "paused",
  retryAfterSec: Math.max(1, Math.ceil((Date.parse(at) - Date.now()) / 1000)),
});

function checkedAnswer(value: unknown): WebhookAnswer | string {
  const parsed = webhookAnswer.safeParse(value);
  return parsed.success
    ? parsed.data
    : (parsed.error.issues[0]?.message ?? "it is not an answer");
}

const refusalsKey = (caller: string) => `extension-webhook-401:${caller}`;

/** Seconds a request has to wait for, 0 when it may run. One address is judged first, so it never uses up everyone's. */
async function spent(
  installationId: string,
  id: string,
  isPublic: boolean,
  { caller, ahead }: { caller: string; ahead: number },
): Promise<number> {
  const minute = { windowMs: 60_000 };
  if (isPublic) {
    // Whatever is still waiting may be a refusal too.
    const refused = await rateLimitSpent(
      refusalsKey(caller),
      PUBLIC_REFUSALS_PER_MINUTE - ahead,
    );
    if (refused) return refused;
    const own = await rateLimit(`extension-webhook-ip:${caller}`, {
      limit: PUBLIC_IP_REQUESTS_PER_MINUTE,
      ...minute,
    });
    if (!own.ok) return Math.max(1, own.retryAfterSec);
  }
  const all = await rateLimit(
    `extension-webhook:${installationId}:${id}${isPublic ? ":public" : ""}`,
    {
      limit: isPublic ? PUBLIC_REQUESTS_PER_MINUTE : REQUESTS_PER_MINUTE,
      ...minute,
    },
  );
  return all.ok ? 0 : Math.max(1, all.retryAfterSec);
}

/**
 * Hands a request to the extension's worker. The caller already checked the secret, or that the webhook is public.
 * Answers at once, unless the webhook is `sync`: then it waits for the worker, its queue included.
 */
export async function receiveWebhook(
  installationId: string,
  id: string,
  request: WebhookRequest,
  opts: { public: boolean; ip: string | null },
): Promise<WebhookResult> {
  const received = Date.now();
  const row = await activeInstallation(
    eq(extensionInstallations.id, installationId),
  );
  const hook = await declaredWebhook(row, id, opts.public);
  if (!row || !hook) return { kind: "unknown" };
  if (isPaused(row)) return pausedUntil(row.pausedUntil!);
  const caller = `${installationId}:${id}:${clientKeyAddress(opts.ip ?? "unknown")}`;
  const ahead = waiting.get(caller) ?? 0;
  if (opts.public) {
    if (ahead >= PUBLIC_IP_WAITING)
      return { kind: "limited", retryAfterSec: 1 };
    waiting.set(caller, ahead + 1);
  }
  const over = () => {
    if (!opts.public) return;
    const left = waiting.get(caller)! - 1;
    if (left) waiting.set(caller, left);
    else waiting.delete(caller);
  };
  const retryAfterSec = await spent(installationId, id, opts.public, {
    caller,
    ahead,
  });
  // The queue is asked last, with no wait before the run takes its place.
  if (retryAfterSec || isBusy(installationId, "webhook")) {
    over();
    return { kind: "limited", retryAfterSec: retryAfterSec || 1 };
  }
  const run = runWorker(
    installationId,
    { group: "webhooks", name: id },
    {
      trigger: "webhook",
      input: opts.public ? { ...request, ip: opts.ip } : request,
    },
  )
    .then(async (outcome): Promise<WebhookResult> => {
      const answer = outcome.ok ? checkedAnswer(outcome.value) : null;
      // Counted here, so a refusal nobody waited for counts too.
      if (opts.public && typeof answer === "object" && answer?.status === 401)
        await rateLimit(refusalsKey(caller), {
          limit: PUBLIC_REFUSALS_PER_MINUTE,
          windowMs: 60_000,
        });
      if (!hook.sync) return { kind: "accepted" };
      if (outcome.pausedUntil) return pausedUntil(outcome.pausedUntil);
      if (answer === null) return { kind: "failed" };
      if (typeof answer === "string") {
        console.error(
          `[extension:${row.slug}] webhooks.${id} gave an answer Deplo does not send: ${answer}`,
        );
        return { kind: "failed" };
      }
      return { kind: "answer", answer };
    })
    .catch((e): WebhookResult => {
      console.error("[extensions] a webhook failed:", e);
      return { kind: "failed" };
    })
    .finally(over);
  // Senders wait a few seconds at most, and the worker may queue: the run's outcome is in its log.
  if (!hook.sync) return { kind: "accepted" };
  const waitMs =
    (row.manifest as Manifest).worker?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<WebhookResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ kind: "timeout" }),
      received + waitMs - Date.now(),
    );
  });
  return Promise.race([run, late]).finally(() => clearTimeout(timer));
}
