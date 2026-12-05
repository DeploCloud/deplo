"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  ArrowUpDown,
  Check,
  ExternalLink,
  GitBranch,
  Globe,
  ListFilter,
  Lock,
  RefreshCw,
  Search,
} from "lucide-react";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { useSettingsLoading } from "@/components/apps/settings/settings-loading";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FieldLabel } from "@/components/ui/info-tip";
import { DisabledTip } from "@/components/ui/tooltip";
import { cn, timeAgo } from "@/lib/utils";
import { gqlAction } from "@/lib/graphql-client";
import { githubWaitLine, useRetryAt } from "@/components/shared/live-state";
import { RepoSearchArt } from "@/components/art/apps";

export interface RepoSummary {
  fullName: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  url: string;
  updatedAt: string;
}

export interface RepoSelection {
  fullName: string;
  branch: string;
}

export type RepoSourceKind = "github" | "connection";

type RepoVisibility = "all" | "public" | "private";
type RepoSort = "recent" | "name";

function RepoVisibilityMark({ private: isPrivate }: { private: boolean }) {
  const Icon = isPrivate ? Lock : Globe;
  return (
    <Icon
      role="img"
      aria-label={isPrivate ? "Private" : "Public"}
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
}

const REPO_SKELETON_WIDTHS = [
  "w-1/2",
  "w-2/3",
  "w-2/5",
  "w-3/5",
  "w-1/3",
  "w-1/2",
];

export function RepoBrowser({
  kind,
  sourceId,
  initial,
  onChange,
  emptyMessage,
  emptyAction,
  avatarUrl,
  avatarFallback,
  repoLinkLabel = "Open repository",
}: {
  kind: RepoSourceKind;
  sourceId: string;
  initial?: { fullName: string; branch: string };
  onChange: (value: RepoSelection | null) => void;
  emptyMessage?: string;
  emptyAction?: React.ReactNode;
  avatarUrl?: string;
  avatarFallback?: string;
  repoLinkLabel?: string;
}) {
  const branchFieldId = React.useId();
  const [repos, setRepos] = React.useState<RepoSummary[]>([]);
  const [loadingRepos, setLoadingRepos] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [visibility, setVisibility] = React.useState<RepoVisibility>("all");
  const [sort, setSort] = React.useState<RepoSort>("recent");
  const [selected, setSelected] = React.useState<RepoSummary | null>(null);
  const [branches, setBranches] = React.useState<string[]>([]);
  const [branch, setBranch] = React.useState("");
  const [browsing, setBrowsing] = React.useState(false);
  const seededRef = React.useRef(false);
  const [unreachable, setUnreachable] = React.useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = React.useState(false);
  const [wait, noteWait] = useRetryAt();
  const pageLoading = useSettingsLoading();
  const initialRef = React.useRef(initial);
  React.useEffect(() => {
    initialRef.current = initial;
  });
  const kindRef = React.useRef(kind);
  React.useEffect(() => {
    kindRef.current = kind;
  });

  const fetchBranches = React.useCallback(
    async (id: string, fullName: string): Promise<string[]> => {
      const res =
        kindRef.current === "github"
          ? await gqlAction<{ githubBranches: string[] }, string[]>(
              `query($installationId: String!, $fullName: String!) {
                githubBranches(installationId: $installationId, fullName: $fullName)
              }`,
              { installationId: id, fullName },
              (d) => d.githubBranches,
            )
          : await gqlAction<{ gitBranches: string[] }, string[]>(
              `query($connectionId: String!, $fullName: String!) {
                gitBranches(connectionId: $connectionId, fullName: $fullName)
              }`,
              { connectionId: id, fullName },
              (d) => d.gitBranches,
            );
      return res.ok && res.data ? res.data : [];
    },
    [],
  );

  const hydrateBranches = React.useCallback(
    async (id: string, repo: RepoSummary, preferred?: string) => {
      const names = await fetchBranches(id, repo.fullName);
      if (!names.length) return;
      setBranches(names);
      const want = preferred && names.includes(preferred) ? preferred : null;
      setBranch(
        want ??
          (names.includes(repo.defaultBranch) ? repo.defaultBranch : names[0]),
      );
    },
    [fetchBranches],
  );

  const loadRepos = React.useCallback(
    async (id: string) => {
      if (!id) return;
      setLoadingRepos(true);
      setSelected(null);
      setBranches([]);
      setBranch("");
      setUnreachable(null);
      const res =
        kindRef.current === "github"
          ? await gqlAction<{ githubRepos: RepoSummary[] }, RepoSummary[]>(
              `query($installationId: String!) {
                githubRepos(installationId: $installationId) {
                  fullName name private defaultBranch url updatedAt
                }
              }`,
              { installationId: id },
              (d) => d.githubRepos,
            )
          : await gqlAction<{ gitRepos: RepoSummary[] }, RepoSummary[]>(
              `query($connectionId: String!) {
                gitRepos(connectionId: $connectionId) {
                  fullName name private defaultBranch url updatedAt
                }
              }`,
              { connectionId: id },
              (d) => d.gitRepos,
            );
      setLoadingRepos(false);
      setLoadedOnce(true);
      noteWait(res.ok ? null : res);
      if (res.ok && res.data) {
        setRepos(res.data);
        const seed = initialRef.current;
        if (!seededRef.current && seed) {
          const match = res.data.find((r) => r.fullName === seed.fullName);
          if (match) {
            seededRef.current = true;
            setSelected(match);
            setBranch(seed.branch || match.defaultBranch);
            setBranches([seed.branch || match.defaultBranch]);
            void hydrateBranches(id, match, seed.branch);
          }
          setUnreachable(match ? null : seed.fullName);
        }
      } else {
        setRepos([]);
        if (!res.ok && !res.retryAt) toast.error(res.error);
      }
    },
    [hydrateBranches, noteWait],
  );

  React.useEffect(() => {
    if (pageLoading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRepos(sourceId);
  }, [sourceId, loadRepos, pageLoading]);

  React.useEffect(() => {
    if (selected && branch) onChange({ fullName: selected.fullName, branch });
    else onChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, branch, sourceId]);

  async function pickRepo(repo: RepoSummary) {
    setSelected(repo);
    setBrowsing(false);
    setBranch(repo.defaultBranch);
    setBranches([repo.defaultBranch]);
    await hydrateBranches(sourceId, repo);
  }

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return repos
      .filter(
        (r) =>
          (visibility === "all" || r.private === (visibility === "private")) &&
          (!q || r.fullName.toLowerCase().includes(q)),
      )
      .sort((a, b) =>
        sort === "name"
          ? a.fullName.localeCompare(b.fullName)
          : a.updatedAt < b.updatedAt
            ? 1
            : -1,
      );
  }, [repos, query, visibility, sort]);

  // An app that already has a repository shows it as a card, so the wait draws that card.
  if (initial?.fullName && (pageLoading || (!loadedOnce && sourceId))) {
    return (
      <SelectedRepoCard
        branchFieldId={branchFieldId}
        avatar={
          avatarUrl !== undefined && (
            <Skeleton className="size-8 shrink-0 rounded-full" />
          )
        }
        title={
          <span className="truncate text-sm font-medium">
            <Bone>{initial.fullName}</Bone>
          </span>
        }
        subtitle={<Bone>Updated 2 days ago</Bone>}
        link={<span className="size-4 shrink-0" />}
        branch={
          <Bone box>
            <Select value={initial.branch}>
              <SelectTrigger className="h-8 w-auto max-w-full min-w-44">
                <span className="flex! min-w-0 items-center gap-2">
                  <GitBranch className="size-4 shrink-0 text-muted-foreground" />
                  {initial.branch}
                </span>
              </SelectTrigger>
            </Select>
          </Bone>
        }
      />
    );
  }

  if (selected && !browsing) {
    return (
      <SelectedRepoCard
        branchFieldId={branchFieldId}
        onBrowse={() => setBrowsing(true)}
        avatar={
          avatarUrl !== undefined && (
            <Avatar className="size-8">
              <AvatarImage src={avatarUrl} alt="" />
              <AvatarFallback className="text-[10px]">
                {(avatarFallback ?? selected.fullName)
                  .slice(0, 2)
                  .toUpperCase()}
              </AvatarFallback>
            </Avatar>
          )
        }
        title={
          <>
            <RepoVisibilityMark private={selected.private} />
            <span className="truncate text-sm font-medium">
              {selected.fullName}
            </span>
          </>
        }
        subtitle={
          selected.updatedAt
            ? `Updated ${timeAgo(selected.updatedAt)}`
            : "Selected repository"
        }
        link={
          selected.url && (
            <a
              href={selected.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={repoLinkLabel}
              className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
            >
              <ExternalLink className="size-4" />
            </a>
          )
        }
        branch={
          <Select value={branch} onValueChange={setBranch}>
            <SelectTrigger
              id={branchFieldId}
              className="h-8 w-auto max-w-full min-w-44"
            >
              <span className="flex! min-w-0 items-center gap-2">
                <GitBranch className="size-4 shrink-0 text-muted-foreground" />
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              {branches.map((b) => (
                <SelectItem key={b} value={b}>
                  {b}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <FieldLabel
          className="text-sm font-medium"
          info="Search the repositories this credential can reach. Don't see one? Grant it access on your git provider."
          docs="git.githubRepos"
        >
          Repository
        </FieldLabel>
        {selected && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto p-0 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setBrowsing(false)}
          >
            Cancel
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search repositories"
            className="pr-9 pl-9"
          />
          <span className="absolute top-1/2 right-1 inline-flex -translate-y-1/2">
            <DisabledTip content={wait && githubWaitLine(wait)}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                onClick={() => loadRepos(sourceId)}
                disabled={wait !== null}
                aria-label="Refresh repositories"
              >
                <RefreshCw
                  className={cn("size-4", loadingRepos && "animate-spin")}
                />
              </Button>
            </DisabledTip>
          </span>
        </div>
        <Select
          value={visibility}
          onValueChange={(v) => setVisibility(v as RepoVisibility)}
        >
          <SelectTrigger
            className="w-full shrink-0 sm:w-[8rem]"
            aria-label="Filter repositories"
          >
            <span className="flex! min-w-0 items-center gap-2">
              {visibility === "all" ? (
                <ListFilter className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <RepoVisibilityMark private={visibility === "private"} />
              )}
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="public">Public</SelectItem>
            <SelectItem value="private">Private</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => setSort(v as RepoSort)}>
          <SelectTrigger
            className="w-full shrink-0 sm:w-[11rem]"
            aria-label="Sort repositories"
          >
            <span className="flex! min-w-0 items-center gap-2">
              <ArrowUpDown className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="recent">Recently updated</SelectItem>
            <SelectItem value="name">Name (A-Z)</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {unreachable && !loadingRepos && (
        <p className="rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/5 px-3 py-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{unreachable}</span> is
          not among the repositories this credential can reach. Grant it access,
          or pick another repository.
          {emptyAction && <span className="mt-1 block">{emptyAction}</span>}
        </p>
      )}

      <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-border p-1">
        {loadingRepos ? (
          REPO_SKELETON_WIDTHS.map((width, i) => (
            <div key={i} className="flex w-full items-center gap-2 px-3 py-2">
              <Skeleton className={cn("h-3.5", width)} />
            </div>
          ))
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 p-4 text-center">
            {repos.length > 0 && <RepoSearchArt className="size-20" />}
            <p className="text-sm text-muted-foreground">
              {wait
                ? githubWaitLine(wait)
                : repos.length === 0
                  ? (emptyMessage ?? "No repositories to show.")
                  : visibility === "all"
                    ? "No repositories match your search."
                    : "No repositories match your filters."}
            </p>
            {repos.length === 0 && emptyAction}
          </div>
        ) : (
          filtered.map((repo) => {
            const isSelected = selected?.fullName === repo.fullName;
            const owner = repo.fullName.split("/")[0];
            return (
              <button
                key={repo.fullName}
                type="button"
                onClick={() => pickRepo(repo)}
                aria-pressed={isSelected}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-accent",
                  isSelected && "bg-accent",
                )}
              >
                <RepoVisibilityMark private={repo.private} />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{repo.name}</span>
                  <span className="text-muted-foreground"> · {owner}</span>
                </span>
                {repo.updatedAt && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {timeAgo(repo.updatedAt)}
                  </span>
                )}
                {isSelected && (
                  <Check className="size-4 shrink-0 text-[var(--success)]" />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function SelectedRepoCard({
  branchFieldId,
  avatar,
  title,
  subtitle,
  link,
  branch,
  onBrowse,
}: {
  branchFieldId: string;
  avatar: React.ReactNode;
  title: React.ReactNode;
  subtitle: React.ReactNode;
  link: React.ReactNode;
  branch: React.ReactNode;
  onBrowse?: () => void;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface">
      <div className="flex items-center gap-3 p-3">
        {avatar}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">{title}</div>
          <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {link}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onBrowse}
          disabled={!onBrowse}
        >
          Change
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 px-3 py-2">
        <FieldLabel
          htmlFor={branchFieldId}
          className="text-xs font-medium text-muted-foreground"
          info="The branch Deplo clones and deploys. New pushes to it can trigger a redeploy."
          docs="deploy.fromGit"
        >
          Branch
        </FieldLabel>
        {branch}
      </div>
    </div>
  );
}
