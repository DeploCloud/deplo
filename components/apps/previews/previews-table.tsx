"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  ExternalLink,
  GitBranch,
  GitFork,
  GitPullRequest,
  Logs,
  MoreHorizontal,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";

import { GitAccount } from "@/components/shared/git-account";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  SortableHead,
  useTableSort,
  type SortState,
} from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  RowActionItem,
  RowKebab,
  type RowAction,
} from "@/components/shared/row-actions";
import { ROW_ACTIONS_CELL } from "@/components/shared/row-actions-cell";
import { DocsLink } from "@/components/ui/docs-link";
import { StatusBadge } from "@/components/shared/status-badge";
import { useLiveApp } from "@/components/apps/app-live-status";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { gqlAction } from "@/lib/graphql-client";
import type { AppPreviewDTO } from "@/lib/data/previews";
import { gitProfileUrl } from "@/lib/utils";
import { SecurityShield } from "@/components/security-updates/security-shield";
import { useFormats } from "@/lib/i18n/format";

/** What a preview's row says it is doing; `offline` is one whose server stopped. */
// What brings an offline preview back besides the next push.
export function RedeployPreviewLabel() {
  const t = useTranslations("deployments.previews");
  return (
    <>
      <RotateCw className="size-4" />
      {t("redeploy")}
    </>
  );
}

export function PreviewStatus({
  preview: p,
  maxActive,
}: {
  preview: AppPreviewDTO;
  maxActive: number;
}) {
  const t = useTranslations("deployments.previews");
  if (p.isFork && !p.approved)
    return (
      <Badge variant="outline" className="gap-1.5">
        <ShieldAlert className="size-3.5 text-[var(--warning)]" />
        {t("needsApproval")}
      </Badge>
    );
  if (p.status === "evicted")
    return (
      <SimpleTooltip content={t("evicted", { max: maxActive })}>
        <span className="inline-flex">
          <StatusBadge status={p.status} />
        </span>
      </SimpleTooltip>
    );
  return <StatusBadge status={p.status} labels={{ offline: t("offline") }} />;
}

const PREVIEW_SORT = {
  pr: (p: AppPreviewDTO) => p.prNumber,
  status: (p: AppPreviewDTO) => (p.closed ? "closed" : p.status),
  preview: (p: AppPreviewDTO) => p.host || null,
  updated: (p: AppPreviewDTO) => Date.parse(p.updatedAt),
};
type PreviewColumn = keyof typeof PREVIEW_SORT;

export function PreviewsTable({
  appSlug,
  previews,
  canDeploy,
  maxActive,
}: {
  appSlug: string;
  previews: AppPreviewDTO[];
  canDeploy: boolean;
  maxActive: number;
}) {
  const t = useTranslations("deployments.previews");
  const tTable = useTranslations("deployments.table");
  const f = useFormats();
  const router = useRouter();
  const [, startTransition] = React.useTransition();
  // With the commit it opened on: the row behind it moves on with a push.
  const [reviewing, setReviewing] = React.useState<{
    id: string;
    sha: string;
  } | null>(null);
  const live = useLiveApp();
  const {
    visible: rows,
    remove,
    restore,
  } = useOptimisticRemove(previews, (p) => p.id);
  const sorted = useTableSort(rows, PREVIEW_SORT);

  const inFlight = rows.some(
    (p) => p.status === "queued" || p.status === "building",
  );
  const lastSeen = React.useRef<string | null>(null);
  React.useEffect(() => {
    const stamp = live
      ? `${live.status}:${live.latestDeploymentId ?? ""}`
      : null;
    if (stamp && stamp !== lastSeen.current) {
      lastSeen.current = stamp;
      if (inFlight) router.refresh();
    }
  }, [live, inFlight, router]);

  function run(
    query: string,
    variables: Record<string, unknown>,
    success: string,
    onError?: () => void,
  ) {
    startTransition(async () => {
      const res = await gqlAction(query, variables);
      if (res.ok) toast.success(success);
      else {
        onError?.();
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  // Closed, evicted and blocked previews hold no slot: counting them reads "at its limit" too early.
  const liveCount = rows.filter(
    (p) => !p.closed && p.status !== "evicted" && p.status !== "blocked",
  ).length;

  return (
    <div className="space-y-3">
      <PreviewsTableFrame sort={sorted.sort} onSort={sorted.toggle}>
        {sorted.rows.map((p) => {
          const blocked = p.isFork && !p.approved;
          const review = blocked && canDeploy;
          const seenSha = reviewing?.id === p.id ? reviewing.sha : p.headSha;
          const openUrl =
            !review && !p.closed && p.status !== "offline" ? p.url : null;
          const logsHref = p.latestDeploymentId
            ? `/apps/${appSlug}/deployments/${p.latestDeploymentId}`
            : null;
          // Below md these join the kebab, or become one when there is none.
          const folded: RowAction[] = [];
          if (review)
            folded.push({
              label: t("review"),
              icon: ShieldCheck,
              onSelect: () => setReviewing({ id: p.id, sha: p.headSha }),
            });
          if (openUrl)
            folded.push({
              label: t("open"),
              icon: ExternalLink,
              external: openUrl,
            });
          if (logsHref)
            folded.push({
              label: t("buildLogs"),
              icon: Logs,
              href: logsHref,
            });
          const fold = canDeploy || folded.length > 1;
          const hideOnPhone = fold ? "max-md:hidden" : undefined;
          return (
            <TableRow key={p.id}>
              <TableCell>
                <a
                  href={p.pullRequestUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 text-sm font-medium hover:underline"
                >
                  <span className="font-mono text-muted-foreground">
                    #{p.prNumber}
                  </span>
                  <span className="line-clamp-1 min-w-64 whitespace-normal">
                    {p.title}
                  </span>
                  {p.securityUpdates && (
                    <SecurityShield {...p.securityUpdates} />
                  )}
                </a>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <GitBranch className="size-3" />
                    <span className="font-mono">{p.headBranch}</span>
                    <span aria-hidden>{t("dialog.to")}</span>
                    <span className="font-mono">{p.baseBranch}</span>
                  </span>
                  {p.author && (
                    <GitAccount
                      login={p.author}
                      provider="github"
                      url={gitProfileUrl("github", p.author)}
                      size="xs"
                    />
                  )}
                  {p.isFork && (
                    <Badge variant="secondary" className="gap-1">
                      <GitFork className="size-3" />
                      {p.headRepo || t("fork")}
                    </Badge>
                  )}
                </p>
              </TableCell>

              <TableCell>
                <PreviewStatus preview={p} maxActive={maxActive} />
              </TableCell>

              <TableCell>
                {p.status === "building" || p.status === "queued" ? (
                  <Skeleton className="h-4 w-40" />
                ) : p.url &&
                  !p.closed &&
                  p.status !== "evicted" &&
                  p.status !== "offline" ? (
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-xs hover:underline"
                  >
                    {p.host}
                  </a>
                ) : p.status === "evicted" || p.status === "offline" ? (
                  <span
                    className="font-mono text-xs text-muted-foreground"
                    title={
                      p.status === "offline"
                        ? t("offlineHint")
                        : t("evictedHint")
                    }
                  >
                    {p.host}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {t("notDeployed")}
                  </span>
                )}
              </TableCell>

              <TableCell
                className="text-xs text-muted-foreground"
                suppressHydrationWarning
              >
                {f.timeAgo(p.updatedAt)}
              </TableCell>

              <TableCell className={`text-right ${ROW_ACTIONS_CELL}`}>
                <div className="flex items-center justify-end gap-1">
                  {review ? (
                    <ConfirmAction
                      variant="default"
                      open={reviewing?.id === p.id}
                      onOpenChange={(v) =>
                        setReviewing(v ? { id: p.id, sha: p.headSha } : null)
                      }
                      trigger={
                        <Button
                          size="sm"
                          variant="outline"
                          className={hideOnPhone}
                        >
                          {t("review")}
                        </Button>
                      }
                      title={t("approve.title")}
                      description={
                        <>
                          {t.rich("approve.description", {
                            number: p.prNumber,
                            repo: p.headRepo || t("approve.aFork"),
                            sha: seenSha.slice(0, 7),
                            strong: (c) => <strong>{c}</strong>,
                            code: (c) => <code className="font-mono">{c}</code>,
                          })}{" "}
                          <DocsLink topic="previews.forksAndSecrets" />
                        </>
                      }
                      consequence={t("approve.consequence")}
                      confirmLabel={t("approve.confirm")}
                      successMessage={t("building")}
                      optimistic
                      onConfirm={async () => {
                        const res = await gqlAction(
                          `mutation ($id: ID!, $headSha: String) { approvePreview(id: $id, headSha: $headSha) { id } }`,
                          { id: p.id, headSha: seenSha },
                        );
                        router.refresh();
                        return res;
                      }}
                    />
                  ) : (
                    openUrl && (
                      <SimpleTooltip content={t("openTip")}>
                        <Button
                          asChild
                          size="icon"
                          variant="ghost"
                          className={hideOnPhone}
                          aria-label={t("openTip")}
                        >
                          <a href={openUrl} target="_blank" rel="noreferrer">
                            <ExternalLink className="size-4" />
                          </a>
                        </Button>
                      </SimpleTooltip>
                    )
                  )}
                  {logsHref && (
                    <SimpleTooltip content={t("logsTip")}>
                      <Button
                        asChild
                        size="icon"
                        variant="ghost"
                        className={hideOnPhone}
                        aria-label={t("logsTip")}
                      >
                        <Link href={logsHref}>
                          <Logs className="size-4" />
                        </Link>
                      </Button>
                    </SimpleTooltip>
                  )}
                  {canDeploy && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={tTable("moreActions")}
                        >
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        {folded.map((a) => (
                          <RowActionItem
                            key={a.label}
                            action={a}
                            className="md:hidden"
                          />
                        ))}
                        <DropdownMenuItem
                          disabled={blocked}
                          onClick={() =>
                            run(
                              `mutation ($id: ID!) { redeployPreview(id: $id) { id } }`,
                              { id: p.id },
                              t("redeployStarted"),
                            )
                          }
                        >
                          <RedeployPreviewLabel />
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <a
                            href={p.pullRequestUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <GitPullRequest className="size-4" />
                            {t("openPullRequest")}
                          </a>
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => {
                            remove(p.id);
                            run(
                              `mutation ($id: ID!) { destroyPreview(id: $id) }`,
                              { id: p.id },
                              t("destroyed"),
                              () => restore(p.id),
                            );
                          }}
                        >
                          <Trash2 className="size-4" />
                          {t("destroy")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                  {!canDeploy && fold && (
                    <div className="md:hidden">
                      <RowKebab
                        title={`#${p.prNumber} ${p.title}`}
                        actions={folded}
                      />
                    </div>
                  )}
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </PreviewsTableFrame>

      {liveCount >= maxActive && (
        <p className="text-xs text-muted-foreground">
          {t("atLimit", { max: maxActive })} <DocsLink topic="previews.limit" />
        </p>
      )}
    </div>
  );
}

function PreviewsTableFrame({
  sort = null,
  onSort,
  children,
}: {
  sort?: SortState<PreviewColumn>;
  onSort?: (column: PreviewColumn) => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("deployments.previews.columns");
  const head = (column: PreviewColumn, label: string, className?: string) =>
    onSort ? (
      <SortableHead
        column={column}
        sort={sort}
        onSort={onSort}
        className={className}
      >
        {label}
      </SortableHead>
    ) : (
      <TableHead className={className}>{label}</TableHead>
    );
  return (
    <Card className="overflow-hidden p-0">
      <Table>
        <TableHeader>
          <TableRow>
            {head("pr", t("pr"))}
            {head("status", t("status"), "w-[140px]")}
            {head("preview", t("preview"))}
            {head("updated", t("updated"), "w-[120px]")}
            <TableHead className="w-[120px] text-right">
              {t("actions")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </Card>
  );
}

// Two open pull requests, their values boned, for the tab's loading state.
export function PreviewsTableSkeleton() {
  const t = useTranslations("deployments.previews");
  return (
    <div className="space-y-3">
      <PreviewsTableFrame>
        {[0, 1].map((i) => (
          <TableRow key={i}>
            <TableCell>
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <Bone>{t("skeletonTitle")}</Bone>
              </span>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <Bone>feature-branch to main</Bone>
              </p>
            </TableCell>
            <TableCell>
              <Bone box>
                <StatusBadge status="ready" />
              </Bone>
            </TableCell>
            <TableCell>
              <span className="font-mono text-xs">
                <Bone>app-pr-12.example.com</Bone>
              </span>
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              <Bone>2 hours ago</Bone>
            </TableCell>
            <TableCell className={`text-right ${ROW_ACTIONS_CELL}`}>
              <div className="flex items-center justify-end gap-1">
                {[ExternalLink, Logs, MoreHorizontal].map((Icon, n) => (
                  <Bone box key={n} className={n < 2 ? "max-md:hidden" : ""}>
                    <Button size="icon" variant="ghost" disabled>
                      <Icon className="size-4" />
                    </Button>
                  </Bone>
                ))}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </PreviewsTableFrame>
    </div>
  );
}

// The tab's heading; the page knows the branch, the loading state bones it.
export function PullRequestsIntro({
  branch,
  actions,
}: {
  branch: React.ReactNode;
  actions: React.ReactNode;
}) {
  const t = useTranslations("deployments.previews.intro");
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
          {t.rich("description", { branch: () => branch })}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </div>
  );
}
