"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { GitBranch, GitFork, Plus } from "lucide-react";

import { GitAccount } from "@/components/shared/git-account";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { gql, gqlAction, retryAtOf } from "@/lib/graphql-client";
import { githubWaitLine, useRetryAt } from "@/components/shared/live-state";
import { gitProfileUrl } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

interface OpenPullRequest {
  number: number;
  title: string;
  headRef: string;
  headSha: string;
  baseRef: string;
  fromFork: boolean;
  draft: boolean;
  authorLogin: string;
}

export function DeployPullRequestDialog({
  appId,
  repoBranch,
}: {
  appId: string;
  repoBranch: string;
}) {
  const t = useTranslations("deployments.previews");
  const tc = useTranslations("common");
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [rows, setRows] = React.useState<OpenPullRequest[] | null>(null);
  const [query, setQuery] = React.useState("");
  const [busy, setBusy] = React.useState<number | null>(null);
  const [wait, noteWait] = useRetryAt();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    setLoading(true);
    setQuery("");
    void gql<{ openPullRequests: OpenPullRequest[] }>(
      `query ($appId: ID!) {
        openPullRequests(appId: $appId) {
          number title headRef headSha baseRef fromFork draft authorLogin
        }
      }`,
      { appId },
    )
      .then((data) => {
        setRows(data.openPullRequests ?? []);
        noteWait(null);
      })
      .catch((e: unknown) => {
        setRows([]);
        const retryAt = retryAtOf(e);
        noteWait({ retryAt });
        if (!retryAt) toast.error(e instanceof Error ? e.message : String(e));
      })
      .finally(() => setLoading(false));
  }

  const filtered = (rows ?? []).filter((p) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      p.title.toLowerCase().includes(q) ||
      p.headRef.toLowerCase().includes(q) ||
      String(p.number).includes(q)
    );
  });

  async function deploy({ number: prNumber, headSha }: OpenPullRequest) {
    setBusy(prNumber);
    const res = await gqlAction(
      `mutation ($appId: ID!, $prNumber: Int!, $headSha: String) {
        deployPullRequest(appId: $appId, prNumber: $prNumber, headSha: $headSha) { id }
      }`,
      { appId, prNumber, headSha },
    );
    setBusy(null);
    if (res.ok) {
      toast.success(t("building"));
      setOpen(false);
      router.refresh();
    } else toast.error(res.error);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Plus className="size-4" />
          {t("newPreview")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const first = filtered[0];
            if (first && !loading && busy === null) void deploy(first);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("dialog.title")}</DialogTitle>
            <DialogDescription>{t("dialog.description")}</DialogDescription>
          </DialogHeader>

          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("dialog.search")}
          />

          <div className="max-h-72 overflow-y-auto rounded-md border border-border">
            {loading ? (
              <div className="flex items-center justify-center py-10">
                <Spinner className="size-4 text-muted-foreground" />
              </div>
            ) : filtered.length === 0 ? (
              <p className="px-3 py-10 text-center text-sm text-muted-foreground">
                {wait
                  ? githubWaitLine(wait)
                  : rows && rows.length === 0
                    ? t("dialog.none")
                    : t("dialog.noMatch")}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {filtered.map((p) => (
                  <li
                    key={p.number}
                    className="flex items-center gap-3 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-sm">
                        <span className="font-mono text-muted-foreground">
                          #{p.number}
                        </span>
                        <span className="line-clamp-1">{p.title}</span>
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <GitBranch className="size-3" />
                          <span className="font-mono">{p.headRef}</span>
                          <span aria-hidden>{t("dialog.to")}</span>
                          <span className="font-mono">{p.baseRef}</span>
                        </span>
                        {p.authorLogin && (
                          <GitAccount
                            login={p.authorLogin}
                            provider="github"
                            url={gitProfileUrl("github", p.authorLogin)}
                            size="xs"
                          />
                        )}
                        {p.draft && (
                          <Badge variant="secondary">{t("dialog.draft")}</Badge>
                        )}
                        {p.fromFork && (
                          <Badge variant="secondary" className="gap-1">
                            <GitFork className="size-3" />
                            {t("dialog.fork")}
                          </Badge>
                        )}
                        {p.baseRef !== repoBranch && (
                          <span>{t("dialog.otherBase")}</span>
                        )}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() => void deploy(p)}
                    >
                      {busy === p.number ? (
                        <Spinner className="size-3.5" />
                      ) : (
                        t("dialog.deploy")
                      )}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
            >
              {tc("cancel")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
