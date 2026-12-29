"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy } from "@dnd-kit/sortable";
import { type ListView } from "@/components/shared/list-toolbar";
import { countBy, inAny } from "@/components/shared/facet-filtering";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useCardSelection } from "@/components/shared/use-card-selection";
import {
  SelectableCard,
  SelectionBar,
  SelectionCanvas,
  useSelectionShortcuts,
} from "@/components/shared/card-selection";
import { DragStack, DRAG_DROP_ANIMATION } from "@/components/shared/drag-stack";
import {
  PendingCards,
  usePendingCreate,
} from "@/components/shared/pending-create";
import { DatabaseCard } from "@/components/storage/database-card";
import { DatabaseListLiveStatusProvider } from "@/components/storage/database-live-status";
import { DatabaseListRuntimeShare } from "@/components/storage/use-database-runtime";
import { DB_TYPES } from "@/components/storage/db-engines";
import { DatabaseLogo } from "@/components/storage/database-logo";
import { gqlAction } from "@/lib/graphql-client";
import { useServerOrder } from "@/components/shared/use-server-order";
import { reorderBlock } from "@/lib/ui/reorder-block";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import type { EnvironmentOption } from "./environment-combobox";
import { NoMatchingDatabasesArt } from "@/components/art/data";
import { DatabasesToolbar } from "./databases-toolbar";
import { SortableCard } from "./sortable-database-card";
import { DatabaseBulkActions } from "./database-bulk-actions";

export type View = ListView;

export function DatabasesGrid({
  databases,
  serverNames,
  canReorder,
  canReveal,
  canControl,
  canDelete,
  createButton,
  environments = [],
  canConfigure = false,
  canMove = false,
}: {
  databases: DatabaseDTO[];
  serverNames: Record<string, string>;
  environments?: EnvironmentOption[];
  canConfigure?: boolean;
  canMove?: boolean;
  canReorder: boolean;
  canReveal: boolean;
  canControl: boolean;
  canDelete: boolean;
  createButton: React.ReactNode;
}) {
  const t = useTranslations("databases.grid");
  const router = useRouter();
  const { pending } = usePendingCreate();
  const [query, setQuery] = React.useState("");
  const [engines, setEngines] = React.useState<string[]>([]);
  const [statuses, setStatuses] = React.useState<string[]>([]);
  const [view, setView] = React.useState<View>("grid");

  const ids = databases.map((d) => d.id);
  const [order, setOrder] = useServerOrder(ids);

  const byId = React.useMemo(
    () => new Map(databases.map((d) => [d.id, d] as const)),
    [databases],
  );
  const ordered = order
    .map((id) => byId.get(id))
    .filter(Boolean) as DatabaseDTO[];

  const q = query.trim().toLowerCase();
  const filtering = q !== "" || engines.length > 0 || statuses.length > 0;
  const filtered = ordered.filter((d) => {
    if (!inAny(engines, [d.type])) return false;
    if (!inAny(statuses, [d.status])) return false;
    if (!q) return true;
    return (
      d.name.toLowerCase().includes(q) ||
      d.type.toLowerCase().includes(q) ||
      d.host.toLowerCase().includes(q)
    );
  });

  // Only when nothing is filtering: a drop on a filtered view would persist a partial order.
  const reorderable = canReorder && !filtering;

  const visibleIds = filtered.filter((d) => !d.migrationRunId).map((d) => d.id);
  const selection = useCardSelection(visibleIds);
  const {
    selected,
    marqueeRef,
    canvasRef,
    onItemClick,
    clear: clearSelection,
    selectAll,
  } = selection;
  const selectedIds = visibleIds.filter((id) => selected.has(id));
  const [bulkDeleteOpen, setBulkDeleteOpen] = React.useState(false);

  async function bulkRun(mutation: string, success: string) {
    const ids = selectedIds;
    const results = await Promise.all(
      ids.map((id) => gqlAction(mutation, { id })),
    );
    router.refresh();
    const failed = results.find((r) => !r.ok);
    if (failed && !failed.ok) toast.error(failed.error);
    else {
      toast.success(success);
      clearSelection();
    }
    return failed ?? { ok: true as const, data: undefined };
  }

  const selectionCount = selectedIds.length;
  useSelectionShortcuts({
    count: selectionCount,
    selectAll,
    clear: clearSelection,
    onDelete: canDelete ? () => setBulkDeleteOpen(true) : undefined,
  });

  const [activeId, setActiveId] = React.useState<string | null>(null);
  const dragGroup = (id: string) =>
    selectedIds.length >= 2 && selectedIds.includes(id) ? selectedIds : [id];
  const activeGroup = activeId ? dragGroup(activeId) : [];
  const groupDragIds = new Set(activeGroup.length >= 2 ? activeGroup : []);
  const activeDb = activeId ? byId.get(activeId) : undefined;

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 6 },
    }),
    useSensor(KeyboardSensor),
  );

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    setActiveId(null);
    if (!over || active.id === over.id) return;
    const next = reorderBlock(
      order,
      String(active.id),
      String(over.id),
      dragGroup(String(active.id)),
    );
    if (!next) return;
    const prev = order;
    setOrder(next);
    void gqlAction(
      `mutation($ids: [ID!]!) { reorderDatabases(databaseIds: $ids) }`,
      { ids: next },
    ).then((res) => {
      if (res.ok) router.refresh();
      else {
        setOrder(prev);
        toast.error(res.error);
      }
    });
  }

  return (
    <DatabaseListLiveStatusProvider ids={ids}>
      <DatabaseListRuntimeShare ids={ids}>
        <div className="space-y-4">
          <DatabasesToolbar
            query={query}
            onQuery={setQuery}
            engines={engines}
            onEngines={setEngines}
            statuses={statuses}
            onStatuses={setStatuses}
            counts={{
              engine: countBy(databases, (d) => d.type),
              status: countBy(databases, (d) => d.status),
            }}
            view={view}
            onView={setView}
            createButton={createButton}
          />

          <SelectionCanvas canvasRef={canvasRef} marqueeRef={marqueeRef}>
            {filtered.length === 0 && pending.length === 0 ? (
              <EmptyState
                graphic={<NoMatchingDatabasesArt />}
                title={t("noMatchTitle")}
                description={t("noMatchDescription")}
              />
            ) : reorderable ? (
              <DndContext
                id="dnd-databases-grid"
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={(e: DragStartEvent) =>
                  setActiveId(String(e.active.id))
                }
                onDragEnd={onDragEnd}
                onDragCancel={() => setActiveId(null)}
              >
                <SortableContext
                  items={filtered.map((d) => d.id)}
                  strategy={rectSortingStrategy}
                >
                  <div className={gridClass(view)}>
                    {filtered.map((d) => (
                      <SortableCard
                        key={d.id}
                        id={d.id}
                        selected={selected.has(d.id)}
                        groupDragging={groupDragIds.has(d.id)}
                        locked={Boolean(d.migrationRunId)}
                        onSelect={(e) => onItemClick(d.id, e)}
                      >
                        {({ handle, dragActive }) => (
                          <DatabaseCard
                            environments={environments}
                            canConfigure={canConfigure}
                            canMove={canMove}
                            canControl={canControl}
                            canDelete={canDelete}
                            db={d}
                            serverName={serverNames[d.serverId]}
                            view={view}
                            dragHandle={handle}
                            dragActive={dragActive}
                            canReveal={canReveal}
                          />
                        )}
                      </SortableCard>
                    ))}
                    <PendingCards />
                  </div>
                </SortableContext>
                <DragOverlay dropAnimation={DRAG_DROP_ANIMATION}>
                  {activeDb ? (
                    <DragStack count={activeGroup.length}>
                      <DatabaseCard
                        environments={environments}
                        canConfigure={canConfigure}
                        canMove={canMove}
                        canControl={canControl}
                        canDelete={canDelete}
                        db={activeDb}
                        serverName={serverNames[activeDb.serverId]}
                        view={view}
                        dragActive
                        canReveal={canReveal}
                      />
                    </DragStack>
                  ) : null}
                </DragOverlay>
              </DndContext>
            ) : (
              <div className={gridClass(view)}>
                {filtered.map((d) => (
                  <SelectableCard
                    key={d.id}
                    id={d.id}
                    selected={selected.has(d.id)}
                    onSelect={(e) => onItemClick(d.id, e)}
                  >
                    <DatabaseCard
                      environments={environments}
                      canConfigure={canConfigure}
                      canMove={canMove}
                      canControl={canControl}
                      canDelete={canDelete}
                      db={d}
                      serverName={serverNames[d.serverId]}
                      view={view}
                      canReveal={canReveal}
                    />
                  </SelectableCard>
                ))}
                <PendingCards />
              </div>
            )}
          </SelectionCanvas>

          <SelectionBar
            count={selectionCount}
            onSelectAll={selectAll}
            onClear={clearSelection}
          >
            <DatabaseBulkActions
              canControl={canControl}
              canDelete={canDelete}
              onStart={() =>
                void bulkRun(
                  `mutation($id: ID!) { setDatabaseRunning(id: $id, running: true) { id } }`,
                  t("started", { count: selectionCount }),
                )
              }
              onStop={() =>
                void bulkRun(
                  `mutation($id: ID!) { setDatabaseRunning(id: $id, running: false) { id } }`,
                  t("stopped", { count: selectionCount }),
                )
              }
              onRestart={() =>
                void bulkRun(
                  `mutation($id: ID!) { restartDatabase(id: $id) { id } }`,
                  t("restarted", { count: selectionCount }),
                )
              }
              onDelete={() => setBulkDeleteOpen(true)}
            />
          </SelectionBar>

          <ConfirmAction
            open={bulkDeleteOpen}
            onOpenChange={setBulkDeleteOpen}
            title={t("deleteTitle", { count: selectionCount })}
            description={t("deleteDescription", { count: selectionCount })}
            confirmLabel={t("deleteConfirm", { count: selectionCount })}
            onConfirm={() =>
              bulkRun(DELETE_DATABASE, t("deleted", { count: selectionCount }))
            }
          />
        </div>
      </DatabaseListRuntimeShare>
    </DatabaseListLiveStatusProvider>
  );
}

const DELETE_DATABASE = `mutation($id: ID!) { deleteDatabase(id: $id) }`;

export function gridClass(view: View): string {
  return view === "list"
    ? "deplo-cards flex flex-col gap-3"
    : "deplo-cards grid gap-4 sm:grid-cols-2 lg:grid-cols-3";
}

export const ENGINE_OPTIONS = DB_TYPES.map((t) => ({
  value: t.id,
  label: t.name,
  leading: <DatabaseLogo type={t.id} size={16} />,
}));
