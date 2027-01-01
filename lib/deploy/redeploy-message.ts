import type { useTranslations } from "next-intl";

import type { DeploySource } from "../types/app";

export const REDEPLOY_MESSAGE: Record<DeploySource, string> = {
  github: "Redeploy of latest commit",
  git: "Redeploy of latest commit",
  "docker-image": "Redeploy of latest image",
  upload: "Redeploy of the uploaded archive",
  compose: "Redeploy of the compose stack",
};

// The titles Deplo writes itself, kept in English on the deployment.
const TITLES = {
  [REDEPLOY_MESSAGE.github]: "redeployCommit",
  [REDEPLOY_MESSAGE["docker-image"]]: "redeployImage",
  [REDEPLOY_MESSAGE.upload]: "redeployUpload",
  [REDEPLOY_MESSAGE.compose]: "redeployStack",
  "Rebuild on a fresh base image": "freshBase",
  "Initial deployment": "initial",
  "Rebuild from scratch": "rebuild",
  "Pull the image again and recreate": "repull",
  "Recreate the whole stack": "recreateStack",
  "Move to a different server": "moveServer",
} as const;

/** A title of Deplo's own in the reader's language; a commit's message stays as its author wrote it. */
export function deploymentTitle(
  t: ReturnType<typeof useTranslations<"deployments.titles">>,
  d: { commitMessage: string; commitSha?: string },
): string {
  const key = Object.hasOwn(TITLES, d.commitMessage)
    ? TITLES[d.commitMessage as keyof typeof TITLES]
    : null;
  if (key) return t(key);
  const version =
    !d.commitSha && /^Update to (\S+)$/.exec(d.commitMessage)?.[1];
  if (version) return t("updateTo", { version });
  const number = /^Pull request #(\d+)$/.exec(d.commitMessage)?.[1];
  return number ? t("pullRequest", { number }) : d.commitMessage;
}

const LABELS = new Set(Object.values(REDEPLOY_MESSAGE));

// A redeploy row borrows the message of an earlier build of the same commit, so a list reads as commits.
export function withRedeployMessages<
  T extends { appId: string; commitSha: string; commitMessage: string },
>(rows: T[]): (T & { redeploy?: boolean })[] {
  const real = new Map<string, string>();
  for (const r of rows) {
    const key = `${r.appId}:${r.commitSha}`;
    if (r.commitSha && !LABELS.has(r.commitMessage) && !real.has(key))
      real.set(key, r.commitMessage);
  }
  return rows.map((r) => {
    const message = LABELS.has(r.commitMessage)
      ? real.get(`${r.appId}:${r.commitSha}`)
      : undefined;
    return message ? { ...r, commitMessage: message, redeploy: true } : r;
  });
}
