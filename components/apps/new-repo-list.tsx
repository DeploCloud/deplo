"use client";

import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";

import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { GitProviderMark } from "@/components/shared/brand-icons";
import { useShownRepos } from "@/components/apps/new-repo-card";
import { newAppHref } from "@/lib/overview-links";
import type { NewRepo } from "@/lib/data/git/new-repos";
import { NoNewReposArt } from "@/components/art/apps";
import { useFormats } from "@/lib/i18n/format";

export function NewRepoList({
  repos,
  teamId,
}: {
  repos: NewRepo[];
  teamId: string;
}) {
  const t = useTranslations("newApp");
  const f = useFormats();
  const { shown } = useShownRepos(repos, teamId);
  if (!shown) return null;
  if (shown.length === 0)
    return (
      <EmptyState
        graphic={<NoNewReposArt />}
        title={t("newRepos.emptyTitle")}
        description={t("newRepos.emptyDescription")}
        docs="deploy.newRepos"
        action={
          <Button asChild size="sm">
            <Link href="/new">{t("title")}</Link>
          </Button>
        }
      />
    );

  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {shown.map((repo) => (
        <li
          key={`${repo.provider}:${repo.fullName}`}
          className="flex items-center gap-3 p-3"
        >
          <GitProviderMark provider={repo.provider} className="size-8" />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <span className="truncate">{repo.fullName}</span>
              {repo.private && (
                <Lock className="size-3 shrink-0 text-muted-foreground" />
              )}
            </p>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {t("newRepos.created", {
                time: f.timeAgo(repo.createdAt),
                branch: repo.defaultBranch,
              })}
            </p>
          </div>
          <Button asChild size="sm">
            <Link
              href={newAppHref(null, {
                repo: repo.fullName,
                branch: repo.defaultBranch,
                installation: repo.installationId ?? undefined,
                connection: repo.connectionId ?? undefined,
                detected: "1",
              })}
            >
              {t("import")}
            </Link>
          </Button>
        </li>
      ))}
    </ul>
  );
}
