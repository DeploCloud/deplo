"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Search, Check, X } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { UserAvatar } from "@/components/shared/user-avatar";
import { usePersonSearch } from "@/components/shared/use-person-search";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { FieldLabel } from "@/components/ui/info-tip";
import { gql, gqlAction } from "@/lib/graphql-client";
import { CAPABILITY_META } from "@/lib/membership-shared";
import { ALL_CAPABILITIES } from "@/lib/types/identity";
import type { Capability } from "@/lib/types/identity";
import { Spinner } from "@/components/ui/spinner";

interface FolderGrant {
  folderId: string;
  userId: string;
  username: string;
  name: string;
  avatarColor: string;
  avatarUrl: string | null;
  capabilities: string[];
  isOwner: boolean;
}

interface ShareCandidate {
  userId: string;
  username: string;
  name: string;
  avatarColor: string;
  avatarUrl: string | null;
}

const GRANTS_QUERY = `query($folderId: ID!) {
  folderAccess(folderId: $folderId) {
    folderId
    userId
    username
    name
    avatarColor
    avatarUrl
    capabilities
    isOwner
  }
}`;

const GRANTABLE_QUERY = `query($folderId: ID!) {
  shareableFolderCapabilities(folderId: $folderId)
}`;

const CANDIDATES_QUERY = `query($folderId: ID!, $query: String) {
  folderShareCandidates(folderId: $folderId, query: $query) {
    userId
    username
    name
    avatarColor
    avatarUrl
  }
}`;

export function ShareFolderDialog({
  folderId,
  folderName,
  open,
  onOpenChange,
}: {
  folderId: string;
  folderName: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("overview.share");
  const tc = useTranslations("common");
  const tp = useTranslations("permissions.caps");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  const [grants, setGrants] = React.useState<FolderGrant[]>([]);
  const [grantable, setGrantable] = React.useState<Capability[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [picked, setPicked] = React.useState<ShareCandidate | null>(null);
  const searchCandidates = React.useCallback(
    (query: string) =>
      gqlAction<{ folderShareCandidates: ShareCandidate[] }, ShareCandidate[]>(
        CANDIDATES_QUERY,
        { folderId, query },
        (d) => d.folderShareCandidates,
      ),
    [folderId],
  );
  const {
    query,
    setQuery,
    results: candidates,
    searching,
    error,
    reset: resetSearch,
  } = usePersonSearch(open && !picked, searchCandidates);
  // Null until a box is ticked: what can be granted may load after the person is picked.
  const [ticked, setTicked] = React.useState<Set<Capability> | null>(null);

  const togglableCaps = React.useMemo(
    () =>
      ALL_CAPABILITIES.filter(
        (c) => c !== "view" && grantable.includes(c) && c in CAPABILITY_META,
      ),
    [grantable],
  );

  const caps = ticked ?? new Set(togglableCaps);

  const reload = React.useCallback(async () => {
    setLoading(true);
    try {
      const [g, cap] = await Promise.all([
        gql<{ folderAccess: FolderGrant[] }>(GRANTS_QUERY, { folderId }),
        gql<{ shareableFolderCapabilities: string[] }>(GRANTABLE_QUERY, {
          folderId,
        }),
      ]);
      setGrants(g.folderAccess);
      setGrantable(cap.shareableFolderCapabilities as Capability[]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [folderId, t]);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- `reload` flips the loading flag before its first await; the fetch is the external system this effect exists to sync with
    if (open) reload();
  }, [open, reload]);

  function resetAddFlow() {
    resetSearch();
    setPicked(null);
    setTicked(null);
  }

  function pickCandidate(c: ShareCandidate) {
    setPicked(c);
    setTicked(null);
  }

  function toggleCap(cap: Capability, on: boolean) {
    const next = new Set(caps);
    if (on) next.add(cap);
    else next.delete(cap);
    setTicked(next);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    save();
  }

  function save() {
    if (!picked) return;
    const capabilities = togglableCaps.filter((c) => caps.has(c));
    const chosen = picked;
    const before = grants;
    setGrants((prev) => [
      ...prev.filter((g) => g.userId !== chosen.userId),
      {
        folderId,
        userId: chosen.userId,
        username: chosen.username,
        name: chosen.name,
        avatarColor: chosen.avatarColor,
        avatarUrl: chosen.avatarUrl,
        capabilities,
        isOwner: false,
      },
    ]);
    resetAddFlow();
    startTransition(async () => {
      const res = await gqlAction<
        { setFolderAccess: FolderGrant[] },
        FolderGrant[]
      >(
        `mutation($folderId: ID!, $userId: ID!, $capabilities: [Capability!]!) {
          setFolderAccess(folderId: $folderId, userId: $userId, capabilities: $capabilities) {
            folderId
            userId
            username
            name
            avatarColor
            avatarUrl
            capabilities
            isOwner
          }
        }`,
        { folderId, userId: chosen.userId, capabilities },
        (d) => d.setFolderAccess,
      );
      if (res.ok) {
        toast.success(t("shared", { username: chosen.username }));
        if (res.data) setGrants(res.data);
        reload();
        router.refresh();
      } else {
        setGrants(before);
        toast.error(res.error);
      }
    });
  }

  function removeGrant(g: FolderGrant) {
    const before = grants;
    setGrants((prev) => prev.filter((x) => x.userId !== g.userId));
    startTransition(async () => {
      const res = await gqlAction<
        { removeFolderAccess: FolderGrant[] },
        FolderGrant[]
      >(
        `mutation($folderId: ID!, $userId: ID!) {
          removeFolderAccess(folderId: $folderId, userId: $userId) {
            folderId
            userId
            username
            name
            avatarColor
            avatarUrl
            capabilities
            isOwner
          }
        }`,
        { folderId, userId: g.userId },
        (d) => d.removeFolderAccess,
      );
      if (res.ok) {
        toast.success(t("removed", { username: g.username }));
        if (res.data) setGrants(res.data);
        reload();
        router.refresh();
      } else {
        setGrants(before);
        toast.error(res.error);
      }
    });
  }

  function capSummary(capabilities: string[]): string {
    const labels = ALL_CAPABILITIES.filter(
      (c) => c !== "view" && capabilities.includes(c),
    ).map((c) => tp(`${c}.label`));
    return labels.length ? labels.join(", ") : t("viewOnly");
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) resetAddFlow();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title", { name: folderName })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <AnimatedHeight
          className="grid grid-cols-[minmax(0,1fr)] gap-4"
          scroll={false}
        >
          <div className="space-y-2">
            <Label>{t("withAccess")}</Label>
            {loading ? (
              <div className="space-y-1" aria-hidden>
                {[0, 1].map((i) => (
                  <div key={i} className="flex items-center gap-3 px-2 py-2">
                    <Skeleton
                      shimmer
                      className="size-8 shrink-0 rounded-full"
                    />
                    <div className="flex flex-1 flex-col gap-1.5">
                      <Skeleton shimmer className="h-3.5 w-28 rounded" />
                      <Skeleton shimmer className="h-3 w-20 rounded" />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-1">
                {grants.map((g) => (
                  <div
                    key={g.userId}
                    className="flex items-center gap-3 rounded-xl border border-border px-2 py-2"
                  >
                    <UserAvatar
                      name={g.name}
                      username={g.username}
                      avatarUrl={g.avatarUrl}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        @{g.username}
                        {g.isOwner && (
                          <span className="ml-2 text-xs font-normal text-muted-foreground">
                            {t("owner")}
                          </span>
                        )}
                      </p>
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        {g.isOwner
                          ? t("fullAccess")
                          : capSummary(g.capabilities)}
                      </p>
                    </div>
                    {!g.isOwner && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("remove", { username: g.username })}
                        disabled={pending}
                        onClick={() => removeGrant(g)}
                      >
                        <X className="size-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <form className="grid gap-4" onSubmit={onSubmit}>
            <div className="space-y-3 border-t border-border pt-4">
              {!picked ? (
                <>
                  <Label>{t("add")}</Label>
                  <div className="relative">
                    <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t("search")}
                      className="pl-9"
                    />
                  </div>
                  <div className="focus-safe-scroll max-h-44 min-h-20 space-y-1 overflow-y-auto">
                    {searching && (
                      <div className="space-y-1" aria-hidden>
                        {[0, 1].map((i) => (
                          <div
                            key={i}
                            className="flex items-center gap-3 px-2 py-2"
                          >
                            <Skeleton
                              shimmer
                              className="size-8 shrink-0 rounded-full"
                            />
                            <Skeleton shimmer className="h-3.5 w-28 rounded" />
                          </div>
                        ))}
                      </div>
                    )}
                    {!searching && error && (
                      <p className="px-1 py-2 text-sm text-destructive">
                        {error}
                      </p>
                    )}
                    {!searching && !error && candidates.length === 0 && (
                      <p className="px-1 py-2 text-sm text-muted-foreground">
                        {query.trim() ? t("noMatch") : t("noneLeft")}
                      </p>
                    )}
                    {candidates.map((c) => (
                      <button
                        type="button"
                        key={c.userId}
                        onClick={() => pickCandidate(c)}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-md border border-transparent px-3 py-2 text-left hover:border-border hover:bg-accent"
                      >
                        <UserAvatar
                          name={c.name}
                          username={c.username}
                          avatarUrl={c.avatarUrl}
                          size="lg"
                        />
                        <span className="flex flex-col">
                          <span className="text-sm font-medium">
                            @{c.username}
                          </span>
                          {c.name && (
                            <span className="text-xs text-muted-foreground">
                              {c.name}
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between rounded-xl border border-border p-3">
                    <div className="flex items-center gap-3">
                      <UserAvatar
                        name={picked.name}
                        username={picked.username}
                        avatarUrl={picked.avatarUrl}
                        size="lg"
                      />
                      <div>
                        <p className="text-sm font-medium">
                          @{picked.username}
                        </p>
                        {picked.name && (
                          <p className="text-xs text-muted-foreground">
                            {picked.name}
                          </p>
                        )}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setPicked(null)}
                    >
                      {t("change")}
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <FieldLabel info={t("grantInfo")} docs="roles.folderGrant">
                      {t("grantLabel")}
                    </FieldLabel>
                    <div className="flex items-start gap-3 rounded-xl px-1 py-1.5 opacity-70">
                      <input
                        type="checkbox"
                        checked
                        disabled
                        className="mt-0.5 size-4 accent-primary"
                      />
                      <div className="space-y-0.5">
                        <p className="text-sm leading-none font-medium">
                          {tp("view.label")}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {tp("view.description")}
                        </p>
                      </div>
                    </div>
                    {togglableCaps.map((cap) => {
                      const id = `sharecap-${folderId}-${cap}`;
                      return (
                        <label
                          key={cap}
                          htmlFor={id}
                          className="flex cursor-pointer items-start gap-3 rounded-md px-3 py-2 hover:bg-accent"
                        >
                          <input
                            id={id}
                            type="checkbox"
                            checked={caps.has(cap)}
                            onChange={(e) => toggleCap(cap, e.target.checked)}
                            className="mt-0.5 size-4 accent-primary"
                          />
                          <div className="space-y-0.5">
                            <p className="text-sm leading-none font-medium">
                              {tp(`${cap}.label`)}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {tp(`${cap}.description`)}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  onOpenChange(false);
                  resetAddFlow();
                }}
                disabled={pending}
              >
                {tc("close")}
              </Button>
              <Button
                type="submit"
                disabled={pending || !picked || grantable.length === 0}
              >
                <span className="grid place-items-center">
                  <span
                    className={cn(
                      "col-start-1 row-start-1 flex items-center gap-2",
                      pending && "invisible",
                    )}
                  >
                    <Check className="size-4" />
                    {t("share")}
                  </span>
                  {pending && (
                    <Spinner className="col-start-1 row-start-1 size-4" />
                  )}
                </span>
              </Button>
            </DialogFooter>
          </form>
        </AnimatedHeight>
      </DialogContent>
    </Dialog>
  );
}
