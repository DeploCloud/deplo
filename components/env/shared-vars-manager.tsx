"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import {
  Plus,
  Trash2,
  Share2,
  AppWindow,
  Boxes,
  Layers,
  Pencil,
} from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { EmptyState } from "@/components/shared/empty-state";
import { RowActions } from "@/components/shared/row-actions";
import { ROW_ACTIONS_CELL } from "@/components/shared/row-actions-cell";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import {
  EnvBulkSelection,
  EnvSelectionCell,
  EnvSelectionHead,
} from "@/components/env/env-bulk-selection";
import { sharedBulkItem } from "@/components/env/env-bulk-items";
import {
  EnvNoteUnderKey,
  EnvValueCell,
  EnvValueUnderKey,
} from "@/components/env/env-value-cell";
import { TimeAgo } from "@/components/shared/time-ago";
import { EnvAuthorCell } from "@/components/env/env-author-cell";
import { SharedVarEditDialog } from "@/components/env/shared-var-edit-dialog";
import { EnvEditButton } from "@/components/env/env-edit-button";
import { SharedWithChips } from "@/components/env/shared-with-chips";
import { EnvFilters } from "@/components/env/env-filters/env-filters-toolbar";
import {
  editorFacet,
  typeFacet,
  updatedFacet,
} from "@/components/env/env-filters/facets";
import type { EnvFacet } from "@/components/env/env-filters/types";
import { useEnvFilters } from "@/components/env/env-filters/use-env-filters";
import { useDialogTarget } from "@/components/shared/use-dialog-target";
import { SharedVarDialog } from "@/components/env/shared-var-wizard/dialog";
import type {
  AppRef,
  ProjectRef,
} from "@/components/env/shared-var-wizard/types";
import { gqlAction } from "@/lib/graphql-client";
import type { SharedVarDTO } from "@/lib/data/shared-vars/team-view";
import { cn } from "@/lib/utils";
import type { TeamEnvironment } from "@/lib/data/environments";
import {
  NoMatchingSharedVarsArt,
  NoSharedVarsArt,
} from "@/components/art/data";

function matchSharing(v: SharedVarDTO, value: string): boolean {
  if (value === "team") return v.teamWide;
  if (value === "project") return v.projectIds.length > 0;
  if (value === "environment") return v.environmentIds.length > 0;
  return v.appIds.length > 0;
}

// Shared with: the first chip the row shows, in the same order.
const SHARED_SORT = {
  key: (v: SharedVarDTO) => v.key,
  value: (v: SharedVarDTO) =>
    v.masked || v.type === "secret" ? null : v.value,
  sharedWith: (v: SharedVarDTO) =>
    [
      ...(v.teamWide ? ["This team"] : []),
      ...v.projects.map((p) => p.name),
      ...v.environments.map((e) => `${e.projectName} · ${e.name}`),
      ...v.apps.map((a) => a.name),
    ][0] ?? null,
  modified: (v: SharedVarDTO) => Date.parse(v.updatedAt),
  author: (v: SharedVarDTO) => {
    const a = v.updatedBy ?? v.createdBy;
    return a?.name.trim() || a?.username;
  },
};

export function SharedVarsManager({
  vars,
  apps,
  projects,
  environments,
  openEditId,
}: {
  vars: SharedVarDTO[];
  apps: AppRef[];
  projects: ProjectRef[];
  environments: TeamEnvironment[];
  openEditId?: string;
}) {
  const t = useTranslations("env");
  const [wizard, setWizard] = React.useState<{
    editing: SharedVarDTO | null;
  } | null>(null);
  const edit = useDialogTarget(vars.find((v) => v.id === openEditId) ?? null);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);
  const router = useRouter();

  React.useEffect(() => {
    if (openEditId) router.replace("/variables?tab=shared", { scroll: false });
  }, [openEditId, router]);

  const projectOfEnv = React.useMemo(
    () => new Map(environments.map((e) => [e.id, e.projectId] as const)),
    [environments],
  );

  const {
    visible: rows,
    remove,
    restore,
  } = useOptimisticRemove(vars, (v) => v.id);

  const facets = React.useMemo<EnvFacet<SharedVarDTO>[]>(() => {
    const reachesProject = (v: SharedVarDTO, projectId: string) =>
      v.projectIds.includes(projectId) ||
      v.environmentIds.some((id) => projectOfEnv.get(id) === projectId);
    const reachesEnvironment = (v: SharedVarDTO, environmentId: string) =>
      v.environmentIds.includes(environmentId) ||
      v.projectIds.some((p) => p === projectOfEnv.get(environmentId));

    const sharingFacet: EnvFacet<SharedVarDTO> = {
      id: "sharing",
      label: t("fields.sharedWith"),
      allLabel: t("sharedManager.anyoneItReaches"),
      icon: Share2,
      info: t("sharedManager.sharingInfo"),
      options: [
        { value: "team", label: t("fields.thisTeam") },
        { value: "project", label: t("fields.projects") },
        { value: "environment", label: t("fields.environments") },
        { value: "app", label: t("fields.specificApps") },
      ].filter((o) => rows.some((v) => matchSharing(v, o.value))),
      match: matchSharing,
    };

    const projectFacet: EnvFacet<SharedVarDTO> = {
      id: "project",
      label: t("fields.project"),
      allLabel: t("fields.allProjects"),
      icon: Boxes,
      info: t("sharedManager.projectInfo"),
      options: projects
        .filter((p) => rows.some((v) => reachesProject(v, p.id)))
        .map((p) => ({ value: p.id, label: p.name })),
      match: reachesProject,
    };

    const environmentFacet: EnvFacet<SharedVarDTO> = {
      id: "environment",
      label: t("fields.environment"),
      allLabel: t("fields.allEnvironments"),
      icon: Layers,
      info: t("sharedManager.environmentInfo"),
      options: environments
        .filter((e) => rows.some((v) => reachesEnvironment(v, e.id)))
        .map((e) => ({ value: e.id, label: e.name, hint: e.projectName })),
      match: reachesEnvironment,
    };

    const appFacet: EnvFacet<SharedVarDTO> = {
      id: "app",
      label: t("fields.app"),
      allLabel: t("fields.allApps"),
      icon: AppWindow,
      info: t("sharedManager.appInfo"),
      options: apps
        .filter((a) => rows.some((v) => v.appIds.includes(a.id)))
        .map((a) => ({ value: a.id, label: a.name })),
      match: (v, value) => v.appIds.includes(value),
    };

    return [
      sharingFacet,
      projectFacet,
      environmentFacet,
      appFacet,
      typeFacet(rows, t),
      editorFacet(rows, t),
      updatedFacet<SharedVarDTO>(t),
    ];
  }, [rows, projects, environments, apps, projectOfEnv, t]);

  const {
    state: filters,
    setState: setFilters,
    shown,
    counts,
  } = useEnvFilters(rows, facets, (v) =>
    [
      ...v.projects.map((p) => p.name),
      ...v.apps.map((a) => a.name),
      ...v.environments.map((e) => `${e.projectName} ${e.name}`),
    ].join(" "),
  );
  const sorted = useTableSort(shown, SHARED_SORT);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">{t("sharedManager.title")}</h3>
          <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
            {t("sharedManager.description")}
          </p>
        </div>
        <Button size="sm" onClick={() => setWizard({ editing: null })}>
          <Plus className="size-4" />
          {t("fields.newShared")}
        </Button>
      </div>

      {rows.length > 0 && (
        <EnvFilters
          state={filters}
          onChange={setFilters}
          facets={facets}
          counts={counts}
        />
      )}

      <EnvBulkSelection
        items={shown.map((row) => sharedBulkItem(row))}
        onRemoved={(ids) => ids.forEach(remove)}
        removeConsequence={t("sharedManager.removeConsequence")}
      >
        {rows.length === 0 ? (
          <EmptyState
            graphic={<NoSharedVarsArt />}
            title={t("sharedManager.emptyTitle")}
            docs="env.shared"
            description={t("sharedManager.emptyDescription")}
          />
        ) : shown.length === 0 ? (
          <EmptyState
            graphic={<NoMatchingSharedVarsArt />}
            title={t("fields.noMatchTitle")}
            description={t("sharedManager.noMatchDescription")}
          />
        ) : (
          <div className="rounded-xl border border-border">
            <Table className="max-md:[&_td]:px-2 max-md:[&_td>div]:flex-wrap max-md:[&_th]:px-2">
              <TableHeader>
                <TableRow>
                  <EnvSelectionHead />
                  <SortableHead
                    column="key"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                    className="whitespace-nowrap max-md:w-full"
                  >
                    {t("fields.key")}
                  </SortableHead>
                  <SortableHead
                    column="value"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                    className="w-full max-md:hidden"
                  >
                    {t("fields.value")}
                  </SortableHead>
                  <SortableHead
                    column="sharedWith"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                    className="whitespace-nowrap max-md:hidden"
                  >
                    {t("fields.sharedWith")}
                  </SortableHead>
                  <SortableHead
                    column="modified"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                    className="whitespace-nowrap max-md:hidden"
                  >
                    {t("fields.lastModified")}
                  </SortableHead>
                  <SortableHead
                    column="author"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                    className="whitespace-nowrap max-md:hidden"
                  >
                    {t("fields.modifiedBy")}
                  </SortableHead>
                  <TableHead className="text-right whitespace-nowrap">
                    <span className="max-md:sr-only">
                      {t("fields.actions")}
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.rows.map((v) => (
                  <TableRow key={v.id}>
                    <EnvSelectionCell id={v.id} />
                    <TableCell className="font-mono text-xs font-medium max-md:break-all max-md:whitespace-normal">
                      {v.key}
                      <EnvNoteUnderKey note={v.note} />
                      <EnvValueUnderKey value={v.value} masked={v.masked} />
                      <SharedWith
                        v={v}
                        className="mt-1.5 font-sans md:hidden"
                      />
                    </TableCell>
                    <TableCell className="max-md:hidden">
                      <EnvValueCell value={v.value} masked={v.masked} />
                    </TableCell>
                    <TableCell className="max-md:hidden">
                      <SharedWith v={v} />
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap text-muted-foreground max-md:hidden">
                      <TimeAgo at={v.updatedAt} />
                    </TableCell>
                    <TableCell className="max-md:hidden">
                      <EnvAuthorCell
                        author={v.updatedBy ?? v.createdBy ?? null}
                      />
                    </TableCell>
                    <TableCell className={`text-right ${ROW_ACTIONS_CELL}`}>
                      <RowActions
                        title={v.key}
                        actions={[
                          {
                            label:
                              v.type === "secret"
                                ? t("fields.editNote")
                                : t("sharedManager.editValue"),
                            icon: Pencil,
                            onSelect: () => edit.show(v),
                          },
                          {
                            label: t("fields.changeSharing"),
                            icon: Share2,
                            onSelect: () => setWizard({ editing: v }),
                          },
                          {
                            label: t("fields.delete"),
                            icon: Trash2,
                            destructive: true,
                            onSelect: () => setDeleteId(v.id),
                          },
                        ]}
                      >
                        <div className="flex justify-end gap-1">
                          <EnvEditButton
                            secret={v.type === "secret"}
                            label={t("sharedManager.editValue")}
                            tooltip={t("sharedManager.editValue")}
                            onClick={() => edit.show(v)}
                          />
                          <SimpleTooltip content={t("fields.changeSharing")}>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setWizard({ editing: v })}
                              aria-label={t("fields.changeSharing")}
                            >
                              <Share2 className="size-4" />
                            </Button>
                          </SimpleTooltip>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => setDeleteId(v.id)}
                            aria-label={t("fields.delete")}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </RowActions>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </EnvBulkSelection>

      {edit.target && (
        <SharedVarEditDialog
          key={`edit:${edit.key}`}
          open={edit.open}
          onOpenChange={edit.onOpenChange}
          editing={edit.target}
          onChangeSharing={() => {
            setWizard({ editing: edit.target });
            edit.onOpenChange(false);
          }}
        />
      )}
      {wizard && (
        <SharedVarDialog
          key={wizard.editing?.id ?? "new"}
          open
          onOpenChange={(v) => !v && setWizard(null)}
          editing={wizard.editing}
          apps={apps}
          projects={projects}
          environments={environments}
        />
      )}
      <ConfirmAction
        open={deleteId !== null}
        onOpenChange={(v) => !v && setDeleteId(null)}
        title={t("sharedManager.deleteTitle")}
        description={t("sharedManager.deleteDescription")}
        confirmLabel={t("fields.delete")}
        successMessage={t("sharedManager.deleted")}
        optimistic
        onConfirm={async () => {
          const id = deleteId!;
          remove(id);
          const res = await gqlAction<{ deleteSharedVar: boolean }>(
            `mutation($id: ID!) { deleteSharedVar(id: $id) }`,
            { id },
          );
          if (res.ok) router.refresh();
          else restore(id);
          return res;
        }}
      />
    </div>
  );
}

// Below md it rides under the key with the value, so the value keeps a usable width.
function SharedWith({ v, className }: { v: SharedVarDTO; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)}>
      <SharedWithChips v={v} />
    </div>
  );
}
