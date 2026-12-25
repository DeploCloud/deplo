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
import { profileInstallation } from "./judge";
import { DEFAULT_TIMEOUT_MS, runWorker } from "./worker-run";

export const REQUESTS_PER_MINUTE = 120;
export const PUBLIC_REQUESTS_PER_MINUTE = 1200;
// `401` answers to one address before it waits out the minute without a worker.
export const PUBLIC_REFUSALS_PER_MINUTE = 20;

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

// Next acts on these instead of sending them.
const NEXT_HEADER = /^x-middleware-/i;

function checkedAnswer(value: unknown): WebhookAnswer | string {
  const parsed = webhookAnswer.safeParse(value);
  if (!parsed.success)
    return parsed.error.issues[0]?.message ?? "it is not an answer";
  const headers = Object.keys(parsed.data.headers ?? {});
  if (headers.some((h) => NEXT_HEADER.test(h)))
    return "an x-middleware-* header";
  return parsed.data;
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
  if (isPaused(row))
    return {
      kind: "paused",
      retryAfterSec: Math.ceil(
        (Date.parse(row.pausedUntil!) - received) / 1000,
      ),
    };
  const refusals = `extension-webhook-401:${installationId}:${id}:${clientKeyAddress(opts.ip ?? "unknown")}`;
  if (opts.public) {
    // Before the cap, so whoever tries keys cannot use up everyone else's requests.
    const retryAfterSec = await rateLimitSpent(
      refusals,
      PUBLIC_REFUSALS_PER_MINUTE,
    );
    if (retryAfterSec) return { kind: "limited", retryAfterSec };
  }
  const minute = await rateLimit(`extension-webhook:${installationId}:${id}`, {
    limit: opts.public ? PUBLIC_REQUESTS_PER_MINUTE : REQUESTS_PER_MINUTE,
    windowMs: 60_000,
  });
  if (!minute.ok)
    return { kind: "limited", retryAfterSec: minute.retryAfterSec };
  const run = runWorker(
    installationId,
    { group: "webhooks", name: id },
    {
      trigger: "webhook",
      input: opts.public ? { ...request, ip: opts.ip } : request,
    },
  )
    .then(async (outcome): Promise<WebhookResult> => {
      if (!hook.sync) return { kind: "accepted" };
      if (!outcome.ok) return { kind: "failed" };
      const answer = checkedAnswer(outcome.value);
      if (typeof answer === "string") {
        console.error(
          `[extension:${row.slug}] webhooks.${id} gave an answer Deplo does not send: ${answer}`,
        );
        return { kind: "failed" };
      }
      // Counted here, so a refusal nobody waited for counts too.
      if (opts.public && answer.status === 401)
        await rateLimit(refusals, {
          limit: PUBLIC_REFUSALS_PER_MINUTE,
          windowMs: 60_000,
        });
      return { kind: "answer", answer };
    })
    .catch((e): WebhookResult => {
      console.error("[extensions] a webhook failed:", e);
      return { kind: "failed" };
    });
  // Senders wait a few seconds at most, and the worker may queue: the run's outcome is in its log.
  if (!hook.sync) return { kind: "accepted" };
  const waitMs =
    (row.manifest as Manifest).worker?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout>;
  const over = new Promise<WebhookResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ kind: "timeout" }),
      received + waitMs - Date.now(),
    );
  });
  return Promise.race([run, over]).finally(() => clearTimeout(timer));
}
