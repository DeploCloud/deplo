import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { apps as appsTable } from "@/lib/db/schema/control-plane/apps";
import { githubInstallation as githubInstallationTable } from "@/lib/db/schema/control-plane/integrations";
import { decryptSecret } from "@/lib/crypto";
import { findAppByAppId } from "@/lib/github/app";
import { parsePushEvent } from "@/lib/deploy/git-webhook";
import { dispatchPushEvent } from "@/lib/deploy/git-webhook-dispatch";
import { handlePullRequestDelivery } from "@/lib/github/webhook-pull-request";
import {
  noteGithubRepos,
  ofRepo,
  type NamedRepo,
} from "@/lib/github/repo-identity";
import { readTextCapped } from "@/lib/http/body-cap";
import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { clearRateLimits, rateLimit } from "@/lib/security";

const REPLAY_WINDOW_MS = 7 * 24 * 60 * 60_000;

export async function POST(request: Request) {
  const paused = await refuseWhileFrozen();
  if (paused) return paused;
  const raw = await readTextCapped(request);
  if (raw instanceof Response) return raw;

  const appId = Number(
    request.headers.get("x-github-hook-installation-target-id"),
  );
  const app = Number.isInteger(appId) ? await findAppByAppId(appId) : null;
  if (!app) {
    console.warn(
      `[github-webhook] ignored: no connected App for appId=${appId}`,
    );
    return new Response("ignored", { status: 202 });
  }

  const secret = decryptSecret(app.webhookSecretEnc);
  const signature = request.headers.get("x-hub-signature-256") ?? "";
  if (!secret || !verifySignature(raw, secret, signature)) {
    console.warn(
      `[github-webhook] 401 invalid signature for app=${app.slug}` +
        (secret
          ? ""
          : " (stored webhook secret is empty - DEPLO_SECRET changed?)"),
    );
    return new Response("invalid signature", { status: 401 });
  }

  // GitHub signs the body, not when it was sent nor the delivery id: the signature is what a replay cannot change.
  const delivery = `github-delivery:${signature}`;
  if (!(await rateLimit(delivery, { limit: 1, windowMs: REPLAY_WINDOW_MS })).ok)
    return new Response("duplicate", { status: 200 });

  try {
    return await handleDelivery(
      raw,
      request.headers.get("x-github-event"),
      app,
    );
  } catch (e) {
    // GitHub's "Redeliver" sends the same body: what failed must be let in again.
    await clearRateLimits([delivery]);
    throw e;
  }
}

async function handleDelivery(
  raw: string,
  event: string | null,
  app: { id: string; slug: string },
): Promise<Response> {
  if (event === "pull_request") return handlePullRequestDelivery(raw, app.id);
  if (event !== null && REPOSITORY_EVENTS.has(event))
    return handleRepositoryDelivery(raw, app.id);
  if (event !== "push") return new Response("ok", { status: 200 });

  let payload: PushPayload;
  try {
    payload = JSON.parse(raw) as PushPayload;
  } catch {
    return new Response("bad payload", { status: 400 });
  }

  const fullName = payload.repository?.full_name;
  const numericInstall = payload.installation?.id;
  const pushEvent = parsePushEvent(payload);
  if (!fullName || !pushEvent.refName || !numericInstall) {
    console.warn(
      `[github-webhook] push ignored: ref=${payload.ref} repo=${fullName ?? "?"} install=${numericInstall ?? "?"}`,
    );
    return new Response("ok", { status: 200 });
  }

  const install = await installationOf(numericInstall, app.id);
  if (!install) {
    console.warn(
      `[github-webhook] no installation row for numeric id ${numericInstall} on app=${app.slug} (repo=${fullName})`,
    );
    return new Response("ok", { status: 200 });
  }

  await noteGithubRepos(install.id, [payload.repository!]);
  const { started, failed } = await dispatchPushEvent({
    match: and(
      eq(appsTable.source, "github"),
      eq(appsTable.repoInstallationId, install.id),
      ofRepo(payload.repository!.id),
    )!,
    repoFullName: fullName,
    event: pushEvent,
    creator: payload.pusher?.name || "github",
    provider: "github",
    commitMessage:
      payload.head_commit?.message || (pushEvent.isTag ? "Tag" : "Push"),
    logTag: "github-webhook",
  });
  // Thrown, so GitHub shows it as failed and a "Redeliver" is let in again.
  if (failed > 0 && started === 0)
    throw new Error(`a push to ${fullName} started no deploy`);

  return new Response("ok", { status: 200 });
}

// Sent to every GitHub App, bar "repository", which only one subscribed to it gets.
const REPOSITORY_EVENTS = new Set([
  "installation",
  "installation_repositories",
  "repository",
]);

async function handleRepositoryDelivery(
  raw: string,
  appId: string,
): Promise<Response> {
  let payload: RepositoryPayload;
  try {
    payload = JSON.parse(raw) as RepositoryPayload;
  } catch {
    return new Response("bad payload", { status: 400 });
  }
  const install = payload.installation?.id
    ? await installationOf(payload.installation.id, appId)
    : undefined;
  if (install)
    await noteGithubRepos(install.id, [
      ...(payload.repository ? [payload.repository] : []),
      ...(payload.repositories ?? []),
      ...(payload.repositories_added ?? []),
    ]);
  return new Response("ok", { status: 200 });
}

// The installation MUST belong to the App whose secret verified this signature.
async function installationOf(numericId: number, appId: string) {
  const rows = await getDb()
    .select()
    .from(githubInstallationTable)
    .where(
      and(
        eq(githubInstallationTable.installationId, numericId),
        eq(githubInstallationTable.appId, appId),
      ),
    )
    .limit(1);
  return rows[0];
}

function verifySignature(
  body: string,
  secret: string,
  header: string,
): boolean {
  if (!header.startsWith("sha256=")) return false;
  const expected =
    "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface PushCommitFiles {
  added?: string[];
  modified?: string[];
  removed?: string[];
}

interface RepositoryPayload {
  installation?: { id?: number };
  repository?: NamedRepo;
  repositories?: NamedRepo[];
  repositories_added?: NamedRepo[];
}

interface PushPayload {
  ref?: string;
  deleted?: boolean;
  repository?: NamedRepo;
  installation?: { id?: number };
  pusher?: { name?: string };
  head_commit?: ({ message?: string } & PushCommitFiles) | null;
  commits?: PushCommitFiles[];
}
