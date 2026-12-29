"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Plus, Trash2, Search, Check } from "lucide-react";
import { DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/shared/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { gql, gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { PANEL_BODY_MAX } from "@/components/shared/sliding-panels";
import { LoadFailed } from "@/components/shared/load-failed";
import { NoSharedVarsDialogArt } from "@/components/art/data";
import { type LinkableSharedVar } from "./env-var-dialog";

export function SharedTab({
  appId,
  sharedVars,
  active,
  canCreate,
  onCreate,
  onClose,
}: {
  appId: string;
  sharedVars?: LinkableSharedVar[];
  active: boolean;
  canCreate: boolean;
  onCreate: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("env");
  const tc = useTranslations("common");
  const [fetched, setFetched] = React.useState<LinkableSharedVar[] | null>(
    null,
  );
  const [error, setError] = React.useState("");
  const [query, setQuery] = React.useState("");
  const vars = sharedVars ?? fetched;

  React.useEffect(() => {
    if (!active || sharedVars || error) return;
    let alive = true;
    gql<{ sharedVarsForApp: LinkableSharedVar[] }>(
      `query($appId: ID!) {
        sharedVarsForApp(appId: $appId) {
          id key masked type targets linked inScope scope
          updatedAt updatedBy { id name username avatarColor avatarUrl extension }
        }
      }`,
      { appId },
    )
      .then((d) => alive && setFetched(d.sharedVarsForApp))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [appId, active, sharedVars, error]);

  const q = query.trim().toLowerCase();
  const filtered = vars?.filter((v) => v.key.toLowerCase().includes(q)) ?? null;

  return (
    <>
      <div
        className={cn("space-y-3 overflow-y-auto px-6 py-4", PANEL_BODY_MAX)}
      >
        {error ? (
          <LoadFailed error={error} onRetry={() => setError("")} />
        ) : vars === null ? (
          <div className="space-y-2 py-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : vars.length === 0 ? (
          <EmptyState
            graphic={<NoSharedVarsDialogArt />}
            title={t("dialog.noSharedTitle")}
            docs="env.shared"
            description={t("dialog.noSharedDescription")}
            className="py-10"
          />
        ) : (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("dialog.searchShared")}
                className="h-9 pl-8"
              />
            </div>
            {filtered && filtered.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t("dialog.noSharedMatch", { query: query.trim() })}
              </p>
            ) : (
              <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                <div className="flex items-center justify-between bg-surface px-3 py-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                  <span>{t("dialog.sharedVariable")}</span>
                  <span aria-hidden />
                </div>
                {filtered!.map((v) => (
                  <SharedVarLinkRow key={v.id} appId={appId} sharedVar={v} />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <DialogFooter className="border-t border-border px-6 py-4">
        {canCreate && (
          <Button variant="outline" onClick={onCreate}>
            <Plus className="size-4" />
            {t("fields.newShared")}
          </Button>
        )}
        <Button onClick={onClose}>{tc("done")}</Button>
      </DialogFooter>
    </>
  );
}

function SharedVarLinkRow({
  appId,
  sharedVar,
}: {
  appId: string;
  sharedVar: LinkableSharedVar;
}) {
  const t = useTranslations("env");
  const router = useRouter();
  const [linked, setLinked] = React.useState(sharedVar.linked);
  const [pending, startTransition] = React.useTransition();

  function toggle(next: boolean) {
    setLinked(next);
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($varId: ID!, $appId: ID!, $linked: Boolean!) {
          setSharedVarAppLink(varId: $varId, appId: $appId, linked: $linked)
        }`,
        { varId: sharedVar.id, appId, linked: next },
      );
      if (res.ok) {
        toast.success(
          next ? t("dialog.addedToApp") : t("dialog.removedFromApp"),
        );
        router.refresh();
      } else {
        setLinked(!next);
        toast.error(res.error);
      }
    });
  }

  const hint = sharedVar.scope ? t(`dialog.scope.${sharedVar.scope}`) : null;

  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2.5 transition-colors hover:bg-surface">
      <div className="min-w-0 space-y-1">
        <p className="truncate font-mono text-xs font-medium">
          {sharedVar.key}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {linked && (
            <Badge variant="muted" className="gap-1 text-[10px] font-normal">
              <Check className="size-3" />
              {t("dialog.addedBadge")}
            </Badge>
          )}
          <span className="text-[10px] text-muted-foreground">
            {hint ??
              (linked ? t("dialog.addedDirectly") : t("dialog.notAdded"))}
          </span>
        </div>
      </div>
      {linked ? (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => toggle(false)}
          disabled={pending}
          aria-label={t("fields.removeFromApp")}
          className="shrink-0 text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="size-4" />
        </Button>
      ) : (
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => toggle(true)}
          disabled={pending}
          aria-label={t("dialog.addToApp")}
          className="shrink-0"
        >
          <Plus className="size-4" />
        </Button>
      )}
    </div>
  );
}
