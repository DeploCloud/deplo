import "server-only";

import { checkRepoVisible } from "../github/repos";
import { readGitCredential } from "../data/git/connections";
import { PROVIDERS } from "./providers/registry";
import type { GitRepo } from "../types/build";
import { userError } from "../i18n/user-error";

const CHECK_TIMEOUT_MS = 10_000;

// ponytail: a regex over our own message text, and it fails OPEN when it misses.
export function isRefusal(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e ?? "");
  const status = /\((\d{3})\)/.exec(msg)?.[1];
  return status === "401" || status === "403" || status === "404";
}

export async function repoCloneRefusal(repo: GitRepo): Promise<string | null> {
  const full = repo.repo?.trim();
  if (!full) return null;

  if (repo.installationId) {
    try {
      await checkRepoVisible(
        repo.installationId,
        full,
        AbortSignal.timeout(CHECK_TIMEOUT_MS),
      );
      return null;
    } catch (e) {
      return isRefusal(e)
        ? userError("integrations.access.appCannotSee", { repo: full }).message
        : null;
    }
  }

  if (repo.connectionId) {
    try {
      const cred = await readGitCredential(repo.connectionId);
      const api = cred ? PROVIDERS[cred.provider]?.api : null;
      if (!cred || !api) return null;
      await api.listBranches(cred, full);
      return null;
    } catch (e) {
      return isRefusal(e)
        ? userError("integrations.access.connectionCannotSee", { repo: full })
            .message
        : null;
    }
  }

  if (repo.provider !== "github") return null;
  try {
    await checkRepoVisible(null, full, AbortSignal.timeout(CHECK_TIMEOUT_MS));
    return null;
  } catch (e) {
    // ONLY a 404 counts: unauthenticated GitHub answers 403 when its 60/h budget is exhausted, which this one is.
    const is404 = /\(404\)/.test(
      e instanceof Error ? e.message : String(e ?? ""),
    );
    return is404
      ? userError("integrations.access.notPublic", { repo: full }).message
      : null;
  }
}
