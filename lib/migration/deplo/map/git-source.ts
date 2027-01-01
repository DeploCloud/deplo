import type { GitRepo } from "../../../types/build";
import type { SourceApplication, SourceGitConnection } from "../../model";
import { blocker, type Note } from "../../note";
import type { DeploExport } from "../export-shape";
import { reportText } from "../../report-text";

// Which connection it clones with, from a source that says; the GitHub App never moves between instances.
export function gitCredentialOf(
  x: DeploExport,
  repo: GitRepo | null,
): { gitConnection?: SourceGitConnection | null; notes: Note[] } {
  if (!repo) return { notes: [] };
  if (repo.installationId)
    return {
      gitConnection: null,
      notes: [blocker(reportText("git.githubApp", { repo: repo.repo }))],
    };
  if (!repo.connectionId) return { gitConnection: null, notes: [] };
  if (!x.gitConnections)
    return {
      gitConnection: null,
      notes: [blocker(reportText("old.gitConnection", { repo: repo.repo }))],
    };
  const conn = x.gitConnections.find((g) => g.id === repo.connectionId);
  if (!conn)
    return {
      gitConnection: null,
      notes: [blocker(reportText("git.connectionGone", { repo: repo.repo }))],
    };
  return {
    gitConnection: {
      provider: conn.provider,
      label: conn.label,
      baseUrl: conn.baseUrl,
      allowPrivateEndpoint: conn.allowPrivateEndpoint,
      username: conn.username,
      token: conn.token,
    },
    notes: [],
  };
}

export function repoFields(repo: GitRepo | null): Partial<SourceApplication> {
  if (!repo) return { sourceType: "git" };
  const [owner = "", ...rest] = repo.repo.split("/");
  const name = rest.join("/");
  const origin = (() => {
    try {
      return new URL(repo.url).origin;
    } catch {
      return null;
    }
  })();
  const common = {
    triggerType: repo.triggerType ?? "push",
    watchPaths: repo.watchPaths ?? [],
    enableSubmodules: repo.submodules === true,
  };
  switch (repo.provider) {
    case "github":
      return {
        ...common,
        sourceType: "github",
        owner,
        repository: name,
        branch: repo.branch,
      };
    case "gitlab":
      return {
        ...common,
        sourceType: "gitlab",
        gitlabPathNamespace: repo.repo,
        gitlabBranch: repo.branch,
        gitlab: { gitlabUrl: origin },
      };
    case "gitea":
      return {
        ...common,
        sourceType: "gitea",
        giteaOwner: owner,
        giteaRepository: name,
        giteaBranch: repo.branch,
        gitea: { giteaUrl: origin },
      };
    case "bitbucket":
      return {
        ...common,
        sourceType: "bitbucket",
        bitbucketOwner: owner,
        bitbucketRepositorySlug: name,
        bitbucketBranch: repo.branch,
      };
    default:
      return {
        ...common,
        sourceType: "git",
        customGitUrl: repo.url,
        customGitBranch: repo.branch,
      };
  }
}
