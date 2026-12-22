import "server-only";

import { createHmac } from "node:crypto";

import type { Manifest, WebhookRequest } from "@deplocloud/sdk/manifest";
import { and, eq } from "drizzle-orm";

import { constantTimeEquals, deriveKey } from "../crypto";
import { getDb } from "../db/client";
import { extensionInstallations } from "../db/schema/control-plane/extensions";
import { rateLimit } from "../security";
import { isPaused } from "./breaker";
import { runWorker } from "./worker-run";

export const REQUESTS_PER_MINUTE = 120;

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

/** Hands a request to the extension's worker and answers at once; the caller already checked its secret. */
export async function receiveWebhook(
  installationId: string,
  id: string,
  request: WebhookRequest,
): Promise<"accepted" | "unknown" | "paused" | "limited"> {
  const [row] = await getDb()
    .select()
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.id, installationId),
        eq(extensionInstallations.status, "active"),
      ),
    );
  const declared = (row?.manifest as Manifest | undefined)?.webhooks;
  if (!declared?.some((w) => w.id === id)) return "unknown";
  if (isPaused(row)) return "paused";
  const minute = await rateLimit(`extension-webhook:${installationId}:${id}`, {
    limit: REQUESTS_PER_MINUTE,
    windowMs: 60_000,
  });
  if (!minute.ok) return "limited";
  // Senders wait a few seconds at most, and the worker may queue: the run's outcome is in its log.
  void runWorker(
    installationId,
    { group: "webhooks", name: id },
    { trigger: "webhook", input: request },
  ).catch((e) => console.error("[extensions] a webhook failed:", e));
  return "accepted";
}
