import "server-only";

import { eq, isNotNull } from "drizzle-orm";

import { loadAppGraph } from "../data/app-graph-load";
import { withKeyedLock } from "../data/keyed-mutex";
import { teamSlugById } from "../data/teams";
import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { appPreviews as appPreviewsTable } from "../db/schema/control-plane/deployments";
import { TransientGithubError, upsertPullRequestComment } from "../github/app";
import { GithubLimitedError } from "../github/limit";
import { githubFullName } from "../github/repo-id";
import { PUBLIC_URL_PLACEHOLDER, resolveManifestBaseUrl } from "../public-url";
import { withTeam } from "../team-path";
import { brandName } from "../branding/current";

const MARKER = "<!-- deplo-preview -->";

export type PreviewCommentState =
  | { kind: "building" }
  | { kind: "ready" }
  | { kind: "failed" }
  | { kind: "canceled" }
  | { kind: "destroyed" }
  | { kind: "awaiting-approval" }
  | { kind: "evicted"; max: number }
  | { kind: "moved" }
  | { kind: "refused"; reason: string };

export function previewCommentBody(input: {
  state: PreviewCommentState;
  url: string;
  host: string;
  buildLogUrl: string | null;
}): string {
  const link = input.url ? `[${input.host}](${input.url})` : "Not deployed";
  const row = (status: string, preview: string): string =>
    [
      "| Status | Preview |",
      "| --- | --- |",
      `| ${status} | ${preview} |`,
    ].join("\n");

  let table: string;
  let note = "";
  switch (input.state.kind) {
    case "building":
      table = row("Building", "Waiting for the build");
      break;
    case "ready":
      table = row("Ready", link);
      break;
    case "failed":
      table = row("Failed", "Not deployed");
      break;
    case "canceled":
      table = row("Stopped", "Not deployed");
      note = `The build was stopped. Redeploy the preview from ${brandName()} to build it again.`;
      break;
    case "destroyed":
      table = row("Torn down", "Not deployed");
      note = "The preview for this pull request has been removed.";
      break;
    case "awaiting-approval":
      table = row("Waiting for approval", "Not deployed");
      note = `This pull request comes from a fork, so a maintainer has to approve it in ${brandName()} before a preview is built.`;
      break;
    case "evicted":
      table = row("Stopped", "Not deployed");
      note = `Stopped to stay within the app's limit of ${input.state.max} live previews. Redeploy it from ${brandName()} to bring the same address back.`;
      break;
    case "moved":
      table = row("Stopped", "Not deployed");
      note = `Stopped because this app's previews moved to another server. Redeploy it from ${brandName()} to build it there.`;
      break;
    case "refused":
      table = row("Not built", "Not deployed");
      note = input.state.reason;
      break;
  }

  const parts = [MARKER, `### ${brandName()} preview`, "", table];
  if (note) parts.push("", note);
  if (input.buildLogUrl) parts.push("", `[Build logs](${input.buildLogUrl})`);
  return parts.join("\n") + "\n";
}

export const COMMENT_RETRY_DELAYS_MS = [2_000, 6_000, 15_000];

export async function retryTransient<T>(
  fn: () => Promise<T>,
  delays: readonly number[],
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof TransientGithubError) || attempt >= delays.length)
        throw e;
      await sleep(delays[attempt]!);
    }
  }
}

// Held back while GitHub refuses, and posted later: only the newest state is ever kept.
function pendingOf(state: PreviewCommentState) {
  return {
    commentPending: state.kind,
    commentPendingDetail:
      state.kind === "evicted"
        ? String(state.max)
        : state.kind === "refused"
          ? state.reason
          : null,
  };
}

function stateOf(kind: string, detail: string | null): PreviewCommentState {
  if (kind === "evicted") return { kind, max: Number(detail) };
  if (kind === "refused") return { kind, reason: detail ?? "" };
  return { kind } as PreviewCommentState;
}

async function setPending(
  previewId: string,
  pending: {
    commentPending: string | null;
    commentPendingDetail: string | null;
  },
): Promise<void> {
  await getDb()
    .update(appPreviewsTable)
    .set(pending)
    .where(eq(appPreviewsTable.id, previewId));
}

/** Posts the comments GitHub held back, once it answers again. */
export async function flushPendingPreviewComments(): Promise<void> {
  const rows = await getDb()
    .select({
      id: appPreviewsTable.id,
      kind: appPreviewsTable.commentPending,
      detail: appPreviewsTable.commentPendingDetail,
    })
    .from(appPreviewsTable)
    .where(isNotNull(appPreviewsTable.commentPending))
    .limit(20);
  // Cleared first: a sync that has nothing to post any more must not stay in line, and a refusal sets it again.
  for (const r of rows) {
    await setPending(r.id, {
      commentPending: null,
      commentPendingDetail: null,
    });
    await syncPreviewComment(r.id, stateOf(r.kind!, r.detail));
  }
}

let disabledForTest = false;

export function __disablePreviewCommentsForTest(disabled = true): void {
  disabledForTest = disabled;
}

export async function syncPreviewComment(
  previewId: string,
  state: PreviewCommentState,
): Promise<void> {
  if (disabledForTest) return;
  // One at a time and in order: two at once would both find no comment, and each post its own.
  await withKeyedLock(`preview-comment:${previewId}`, () =>
    postPreviewComment(previewId, state),
  );
}

async function postPreviewComment(
  previewId: string,
  state: PreviewCommentState,
): Promise<void> {
  try {
    const rows = await getDb()
      .select()
      .from(appPreviewsTable)
      .where(eq(appPreviewsTable.id, previewId))
      .limit(1);
    const p = rows[0];
    if (!p) return;
    const wanted = await getDb()
      .select({ comment: appsTable.previewComment })
      .from(appsTable)
      .where(eq(appsTable.id, p.appId))
      .limit(1);
    if (!wanted[0]?.comment) return;
    const app = await loadAppGraph(p.appId);
    const installationId = app?.repo?.installationId;
    const fullName = app?.repo ? githubFullName(app.repo) : null;
    if (!app || !installationId || !fullName) return;

    const base = resolveManifestBaseUrl();
    const buildLogUrl =
      base && base !== PUBLIC_URL_PLACEHOLDER && p.latestDeploymentId
        ? base +
          withTeam(
            `/apps/${app.slug}/deployments/${p.latestDeploymentId}`,
            await teamSlugById(app.teamId),
          )
        : null;

    const body = previewCommentBody({
      state,
      url: p.url,
      host: p.host,
      buildLogUrl,
    });
    const commentId = await retryTransient(
      () =>
        upsertPullRequestComment({
          installationId,
          fullName,
          prNumber: p.prNumber,
          commentId: p.commentId,
          body,
        }),
      COMMENT_RETRY_DELAYS_MS,
    );
    if (p.commentPending)
      await setPending(previewId, {
        commentPending: null,
        commentPendingDetail: null,
      });
    if (commentId && commentId !== p.commentId) {
      await getDb()
        .update(appPreviewsTable)
        .set({ commentId })
        .where(eq(appPreviewsTable.id, previewId));
    }
  } catch (e) {
    if (e instanceof GithubLimitedError || e instanceof TransientGithubError)
      await setPending(previewId, pendingOf(state)).catch(() => {});
    console.warn(
      `[deplo-pr-comment] ${previewId}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
