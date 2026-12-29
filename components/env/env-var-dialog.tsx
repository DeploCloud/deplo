"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Plus,
  Trash2,
  Share2,
  ChevronLeft,
  Info,
  Search,
  Check,
  Database,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tabs,
  SegmentedTabsList,
  SegmentedTabsTrigger,
} from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/shared/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { gql, gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { envNameLooksSensitive } from "@/lib/env/env-secret-name";
import { clashingKeys } from "@/components/env/env-parse";
import { ReplaceExistingConfirm } from "@/components/env/replace-existing-confirm";
import {
  EnvRowsEditor,
  filledRows,
  invalidRows,
  type EnvRow,
} from "@/components/env/env-rows-editor";
import { SecretRow } from "@/components/env/secret-row";
import {
  EnvVarEditForm,
  linkedOf,
  useSavedToast,
  type AutoLinked,
  type SavedVar,
} from "@/components/env/env-var-edit-form";
import {
  SlidingPanels,
  PANEL_BODY_MAX,
} from "@/components/shared/sliding-panels";
import type {
  AppRef,
  ProjectRef,
} from "@/components/env/shared-var-wizard/types";
import { SharedVarWizardBody } from "@/components/env/shared-var-wizard/wizard-body";
import { DatabaseTab } from "@/components/env/database-tab";
import { LoadFailed } from "@/components/shared/load-failed";
import type { EnvVarDTO } from "@/lib/types/env";
import type { AppSharedVarDTO } from "@/lib/data/shared-vars/app-view";
import type { TeamEnvironment } from "@/lib/data/environments";
import { NoSharedVarsDialogArt } from "@/components/art/data";

type LinkableSharedVar = Omit<AppSharedVarDTO, "value">;

export function EnvVarDialog({
  open,
  onOpenChange,
  appId,
  editing,
  existingKeys = [],
  appKeys = [],
  sharedVars,
  canCreateShared = false,
  apps = [],
  projects = [],
  environments = [],
  tab,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  appId: string;
  editing: EnvVarDTO | null;
  // Opened on Shared or Database: a variable typed by hand is added in the list instead.
  tab?: "shared" | "database";
  existingKeys?: string[];
  // Every key on the app, secrets included: a connection may replace any of them.
  appKeys?: string[];
  sharedVars?: LinkableSharedVar[];
  canCreateShared?: boolean;
  apps?: AppRef[];
  projects?: ProjectRef[];
  environments?: TeamEnvironment[];
}) {
  if (editing) {
    return (
      <EnvVarEditForm
        open={open}
        onOpenChange={onOpenChange}
        appId={appId}
        editing={editing}
      />
    );
  }
  return (
    <AddDialog
      open={open}
      onOpenChange={onOpenChange}
      appId={appId}
      existingKeys={existingKeys}
      appKeys={appKeys}
      sharedVars={sharedVars}
      canCreateShared={canCreateShared}
      apps={apps}
      projects={projects}
      environments={environments}
      tab={tab}
    />
  );
}

const ADD_TABS = ["standalone", "shared", "database"] as const;
type AddTab = (typeof ADD_TABS)[number];

const ADD_PANELS = [...ADD_TABS, "new-shared"] as const;
type AddPanel = (typeof ADD_PANELS)[number];

const PANEL_LABEL = {
  standalone: "fields.standalone",
  shared: "fields.shared",
  database: "fields.database",
  "new-shared": "fields.newShared",
} as const satisfies Record<AddPanel, string>;

function AddDialog({
  open,
  onOpenChange,
  appId,
  existingKeys,
  appKeys,
  sharedVars,
  canCreateShared,
  apps,
  projects,
  environments,
  tab: firstTab,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  appId: string;
  existingKeys: string[];
  appKeys: string[];
  sharedVars?: LinkableSharedVar[];
  canCreateShared: boolean;
  apps: AppRef[];
  projects: ProjectRef[];
  environments: TeamEnvironment[];
  tab?: "shared" | "database";
}) {
  const t = useTranslations("env");
  const [tab, setTab] = React.useState<AddTab>(firstTab ?? "standalone");
  const [creating, setCreating] = React.useState(false);
  const panel: AddPanel = creating ? "new-shared" : tab;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        selfManaged
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogHeader className="px-6 pt-6 pb-4">
          <DialogTitle>{t("dialog.title")}</DialogTitle>
          <DialogDescription>
            {firstTab ? t("dialog.linkDescription") : t("dialog.description")}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as AddTab)}
          className="flex min-h-0 flex-col"
        >
          <div className="border-b border-border px-6 pb-4">
            {creating ? (
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 h-9 text-muted-foreground hover:text-foreground"
                onClick={() => setCreating(false)}
              >
                <ChevronLeft className="size-4" />
                {t("dialog.sharedVariables")}
              </Button>
            ) : (
              <SegmentedTabsList>
                {!firstTab && (
                  <SegmentedTabsTrigger value="standalone">
                    <Plus />
                    {t("fields.standalone")}
                  </SegmentedTabsTrigger>
                )}
                <SegmentedTabsTrigger value="shared">
                  <Share2 />
                  {t("fields.shared")}
                </SegmentedTabsTrigger>
                <SegmentedTabsTrigger value="database">
                  <Database />
                  {t("fields.database")}
                </SegmentedTabsTrigger>
              </SegmentedTabsList>
            )}
          </div>

          <SlidingPanels
            panels={ADD_PANELS}
            current={panel}
            labelFor={(p) => t(PANEL_LABEL[p])}
            render={(p) =>
              p === "standalone" ? (
                <StandaloneTab
                  appId={appId}
                  existingKeys={existingKeys}
                  onDone={() => onOpenChange(false)}
                />
              ) : p === "shared" ? (
                <SharedTab
                  appId={appId}
                  sharedVars={sharedVars}
                  active={panel === "shared"}
                  canCreate={canCreateShared}
                  onCreate={() => setCreating(true)}
                  onClose={() => onOpenChange(false)}
                />
              ) : p === "database" ? (
                <DatabaseTab
                  appId={appId}
                  appKeys={appKeys}
                  active={panel === "database"}
                  onDone={() => onOpenChange(false)}
                />
              ) : (
                canCreateShared && (
                  <SharedVarWizardBody
                    nested
                    editing={null}
                    apps={apps}
                    projects={projects}
                    environments={environments}
                    defaultAppIds={[appId]}
                    onOpenChange={setCreating}
                  />
                )
              )
            }
          />
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function StandaloneTab({
  appId,
  existingKeys,
  onDone,
}: {
  appId: string;
  existingKeys: string[];
  onDone: () => void;
}) {
  const t = useTranslations("env");
  const tc = useTranslations("common");
  const savedToast = useSavedToast();
  const [rows, setRows] = React.useState<EnvRow[]>([{ key: "", value: "" }]);
  const [clashes, setClashes] = React.useState<string[]>([]);
  const [secret, setSecret] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const router = useRouter();

  const filled = filledRows(rows);
  const invalid = invalidRows(rows);
  const looksSecret =
    !secret &&
    filled.length === 1 &&
    envNameLooksSensitive(filled[0].key.trim());

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    const found = clashingKeys(
      filled.map((r) => r.key),
      existingKeys,
    );
    if (found.length > 0) setClashes(found);
    else save();
  }

  function save() {
    startTransition(async () => {
      if (filled.length === 1) {
        const res = await gqlAction<{ upsertEnv: SavedVar }>(
          `mutation($input: UpsertEnvInput!) {
            upsertEnv(input: $input) { key connected database { name } }
          }`,
          {
            input: {
              appId,
              key: filled[0].key.trim(),
              value: filled[0].value,
              type: secret ? "secret" : "plain",
              note: filled[0].note?.trim() || undefined,
            },
          },
        );
        if (res.ok) {
          onDone();
          savedToast(t("fields.variableAdded"), linkedOf(res.data?.upsertEnv));
        } else toast.error(res.error);
        router.refresh();
        return;
      }
      type AddResult = {
        added: number;
        skippedSecrets: number;
        autoLinked: AutoLinked[];
      };
      const res = await gqlAction<{ addEnv: AddResult }, AddResult>(
        `mutation($appId: ID!, $entries: [EnvEntryInput!]!) {
          addEnv(id: $appId, entries: $entries) {
            added skippedSecrets autoLinked { key database }
          }
        }`,
        {
          appId,
          entries: filled.map((r) => ({
            key: r.key.trim(),
            value: r.value,
            note: r.note?.trim() || undefined,
          })),
        },
        (d) => d.addEnv,
      );
      if (res.ok && res.data != null) {
        onDone();
        const { added, skippedSecrets, autoLinked } = res.data;
        savedToast(
          skippedSecrets > 0
            ? t("manager.addedSkipped", { added, skipped: skippedSecrets })
            : t("dialog.added", { added }),
          autoLinked,
        );
      } else if (!res.ok) {
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  return (
    <>
      <form onSubmit={onSubmit}>
        <div
          className={cn("space-y-4 overflow-y-auto px-6 py-4", PANEL_BODY_MAX)}
        >
          <EnvRowsEditor rows={rows} onChange={setRows} notes />

          {looksSecret && (
            <p className="flex items-start gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-xs text-muted-foreground">
              <Info className="mt-px size-3.5 shrink-0" />
              <span>
                {t("dialog.looksSecret", { key: filled[0].key.trim() })}
              </span>
            </p>
          )}

          {filled.length > 1 ? (
            <p className="flex items-start gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-xs text-muted-foreground">
              <Info className="mt-px size-3.5 shrink-0" />
              <span>{t("dialog.pastedPlain")}</span>
            </p>
          ) : (
            <SecretRow secret={secret} onChange={setSecret} />
          )}
        </div>

        <DialogFooter className="items-center border-t border-border px-6 py-4 sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {t("dialog.pasteHint")}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onDone}>
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending || filled.length === 0 || invalid.length > 0}
            >
              {pending && <Spinner className="size-4" />}
              {t("dialog.addCount", { count: filled.length })}
            </Button>
          </div>
        </DialogFooter>
      </form>
      <ReplaceExistingConfirm
        keys={clashes}
        noun="variable"
        onClose={() => setClashes([])}
        onConfirm={save}
      />
    </>
  );
}

function SharedTab({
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
