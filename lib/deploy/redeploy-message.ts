import type { DeploySource } from "../types/app";

export const REDEPLOY_MESSAGE: Record<DeploySource, string> = {
  github: "Redeploy of latest commit",
  git: "Redeploy of latest commit",
  "docker-image": "Redeploy of latest image",
  upload: "Redeploy of the uploaded archive",
  compose: "Redeploy of the compose stack",
};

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
