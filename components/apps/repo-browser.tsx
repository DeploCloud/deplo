"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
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
import { cn } from "@/lib/utils";
import { gqlAction } from "@/lib/graphql-client";
import { githubWaitLine, useRetryAt } from "@/components/shared/live-state";
import { RepoSearchArt } from "@/components/art/apps";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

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

type RepoVisibility = "all" | "public" | "private";
type RepoSort = "recent" | "name";

function RepoVisibilityMark({ private: isPrivate }: { private: boolean }) {
  const t = useTranslations("newApp.repos");
  const Icon = isPrivate ? Lock : Globe;
  return (
    <Icon
      role="img"
      aria-label={isPrivate ? t("private") : t("public")}
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
}

function latest(
  ref: React.MutableRefObject<AbortController | null>,
): AbortController {
  ref.current?.abort();
  ref.current = new AbortController();
  return ref.current;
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
  sourceId,
  initial,
  onChange,
  emptyMessage,
  emptyAction,
  avatarUrl,
  avatarFallback,
  repoLinkLabel,
}: {
  sourceId: string;
  initial?: { fullName: string; branch: string };
  onChange: (value: RepoSelection | null) => void;
  emptyMessage?: string;
  emptyAction?: React.ReactNode;
  avatarUrl?: string;
  avatarFallback?: string;
  repoLinkLabel?: string;
}) {
  const t = useTranslations("newApp.repos");
  const tc = useTranslations("common");
  const f = useFormats();
  const branchFieldId = React.useId();
  const [repos, setRepos] = React.useState<RepoSummary[]>([]);
  const [loadingRepos, setLoadingRepos] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [visibility, setVisibility] = React.useState<RepoVisibility>("all");
  const [sort, setSort] = React.useState<RepoSort>("recent");
  const [selected, setSelected] = React.useState<
    (Omit<RepoSummary, "private"> & { private: boolean | null }) | null
  >(null);
  const [branches, setBranches] = React.useState<string[]>([]);
  const [branch, setBranch] = React.useState("");
  const [browsing, setBrowsing] = React.useState(false);
  const seededRef = React.useRef(false);
  const [unreachable, setUnreachable] = React.useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = React.useState(false);
  const [wait, noteWait] = useRetryAt();
  const pageLoading = useSettingsLoading();
  const initialRef = React.useRef(initial);
  const initialSource = React.useRef(sourceId);
  React.useEffect(() => {
    initialRef.current = initial;
  });
  // Only the latest answer counts: an older one landing last would pick a branch of another repo.
  const reposCall = React.useRef<AbortController | null>(null);
  const branchesCall = React.useRef<AbortController | null>(null);

  const fetchBranches = React.useCallback(
    async (
      id: string,
      fullName: string,
      signal: AbortSignal,
    ): Promise<string[]> => {
      const res = await gqlAction<{ gitBranches: string[] }, string[]>(
        `query($connectionId: ID!, $fullName: String!) {
          gitBranches(connectionId: $connectionId, fullName: $fullName)
        }`,
        { connectionId: id, fullName },
        (d) => d.gitBranches,
        { signal },
      );
      return res.ok && res.data ? res.data : [];
    },
    [],
  );

  const hydrateBranches = React.useCallback(
    async (id: string, repo: RepoSummary, preferred?: string) => {
      const call = latest(branchesCall);
      const names = await fetchBranches(id, repo.fullName, call.signal);
      if (call.signal.aborted || !names.length) return;
      // A long list is cut short, so a branch missing from it is still the one to keep.
      const want = preferred || repo.defaultBranch;
      setBranches(names.includes(want) ? names : [want, ...names]);
      setBranch(want);
    },
    [fetchBranches],
  );

  const loadRepos = React.useCallback(
    async (id: string, asked = false) => {
      if (!id) return;
      const call = latest(reposCall);
      branchesCall.current?.abort();
      setLoadingRepos(true);
      setSelected(null);
      setBranches([]);
      setBranch("");
      setUnreachable(null);
      const res = await gqlAction<{ gitRepos: RepoSummary[] }, RepoSummary[]>(
        `query($connectionId: ID!) {
          gitRepos(connectionId: $connectionId) {
            fullName name private defaultBranch url updatedAt
          }
        }`,
        { connectionId: id },
        (d) => d.gitRepos,
        { signal: call.signal },
      );
      if (call.signal.aborted) return;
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
        // A list that cannot be read says nothing about the repository in use: it stays.
        const kept = id === initialSource.current ? initialRef.current : null;
        if (kept) {
          setSelected({
            fullName: kept.fullName,
            name: kept.fullName.split("/").pop() ?? kept.fullName,
            private: null,
            defaultBranch: kept.branch,
            url: "",
            updatedAt: "",
          });
          setBranch(kept.branch);
          setBranches([kept.branch]);
        }
        if (!res.ok && !res.retryAt && (asked || !kept)) toast.error(res.error);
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
        subtitle={<Bone>{t("updatedSkeleton")}</Bone>}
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
        onBrowse={() => {
          setBrowsing(true);
          if (!repos.length) void loadRepos(sourceId, true);
        }}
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
            {selected.private !== null && (
              <RepoVisibilityMark private={selected.private} />
            )}
            <span className="truncate text-sm font-medium">
              {selected.fullName}
            </span>
          </>
        }
        subtitle={
          selected.updatedAt
            ? t("updated", { time: f.timeAgo(selected.updatedAt) })
            : t("selected")
        }
        link={
          selected.url && (
            <a
              href={selected.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={repoLinkLabel ?? t("openRepo")}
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
          info={t("info")}
          docs="git.githubRepos"
        >
          {t("label")}
        </FieldLabel>
        {selected && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto p-0 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setBrowsing(false)}
          >
            {tc("cancel")}
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search")}
            className="pr-9 pl-9"
          />
          <span className="absolute top-1/2 right-1 inline-flex -translate-y-1/2">
            <DisabledTip content={wait && githubWaitLine(wait)}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                onClick={() => loadRepos(sourceId, true)}
                disabled={wait !== null}
                aria-label={t("refresh")}
              >
                <Spinner
                  icon={RefreshCw}
                  spinning={loadingRepos}
                  className="size-4"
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
            aria-label={t("filter")}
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
            <SelectItem value="all">{t("all")}</SelectItem>
            <SelectItem value="public">{t("public")}</SelectItem>
            <SelectItem value="private">{t("private")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => setSort(v as RepoSort)}>
          <SelectTrigger
            className="w-full shrink-0 sm:w-[11rem]"
            aria-label={t("sort")}
          >
            <span className="flex! min-w-0 items-center gap-2">
              <ArrowUpDown className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="recent">{t("recent")}</SelectItem>
            <SelectItem value="name">{t("byName")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {unreachable && !loadingRepos && (
        <p className="rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/5 px-3 py-2 text-xs text-muted-foreground">
          {t.rich("unreachable", {
            repo: unreachable,
            name: (c) => (
              <span className="font-medium text-foreground">{c}</span>
            ),
          })}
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
                  ? (emptyMessage ?? t("empty"))
                  : visibility === "all"
                    ? t("noMatchSearch")
                    : t("noMatchFilters")}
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
                    {f.timeAgo(repo.updatedAt)}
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
  const t = useTranslations("newApp.repos");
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
          {t("change")}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 px-3 py-2">
        <FieldLabel
          htmlFor={branchFieldId}
          className="text-xs font-medium text-muted-foreground"
          info={t("branchInfo")}
          docs="deploy.fromGit"
        >
          {t("branch")}
        </FieldLabel>
        {branch}
      </div>
    </div>
  );
}
