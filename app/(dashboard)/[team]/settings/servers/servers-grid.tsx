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
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";

import { SortableItem } from "@/components/apps/apps-grid/sortable-item";
import { DragStack, DRAG_DROP_ANIMATION } from "@/components/shared/drag-stack";
import { EmptyState } from "@/components/shared/empty-state";
import { countBy, teamFacetOptions } from "@/components/shared/facet-filtering";
import { useUrlFacets } from "@/components/shared/filter-facet";
import type { ListView } from "@/components/shared/view-toggle";
import {
  SERVER_FACETS,
  ServersToolbar,
  filterServers,
  gridClass,
} from "@/components/servers/servers-toolbar";
import { gqlAction } from "@/lib/graphql-client";
import { reorderBlock } from "@/lib/ui/reorder-block";
import { byOrder } from "@/components/servers/display-order";
import { useCardSelection } from "@/components/shared/use-card-selection";
import {
  SelectionCanvas,
  useSelectionShortcuts,
} from "@/components/shared/card-selection";
import { ServerSelectionBar } from "@/components/servers/server-bulk";
import { ServerCard, type ServerCardData } from "./server-card";
import { useServerHealth } from "./server-health-provider";
import { NoMatchingServersArt } from "@/components/art/team";

// While filtering, cards stay put: a partial list has no place to move into.
const still = () => null;

const REORDER_SERVERS = `mutation($ids: [ID!]!) { reorderServers(serverIds: $ids) }`;

/** The page's order, until a drag moves it ahead of the next refresh. */
function useLocalOrder(ids: string[]) {
  const key = ids.join(" ");
  const [state, setState] = React.useState({ key, order: ids });
  if (state.key !== key) setState({ key, order: ids });
  const set = React.useCallback(
    (order: string[]) => setState({ key, order }),
    [key],
  );
  return [state.key === key ? state.order : ids, set] as const;
}

export function ServersGrid({
  servers,
  view,
}: {
  servers: ServerCardData[];
  view: ListView;
}) {
  const t = useTranslations("servers.list");
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [picked, setPicked] = useUrlFacets(SERVER_FACETS);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [, startMove] = React.useTransition();

  const [serverOrder, setServerOrder] = useLocalOrder(servers.map((s) => s.id));

  const q = query.trim().toLowerCase();
  const faceted = picked.team.length > 0 || picked.use.length > 0;
  const canReorder = q === "" && !faceted;
  const pool = byOrder(servers, serverOrder);
  const shown = filterServers(pool, {
    query,
    teams: picked.team,
    uses: picked.use,
  });
  const byId = new Map(servers.map((s) => [s.id, s]));

  const { selected, canvasRef, marqueeRef, onItemClick, clear, selectAll } =
    useCardSelection(shown.map((s) => s.id));
  useSelectionShortcuts({ count: selected.size, selectAll, clear });
  const { checkOne } = useServerHealth();
  const chosen = shown.filter((s) => selected.has(s.id));
  const groupDrag =
    activeId !== null && selected.has(activeId) && selected.size > 1;
  const dragging = activeId !== null;
  const active = activeId ? (byId.get(activeId) ?? null) : null;
  const strategy = !canReorder
    ? still
    : view === "list"
      ? verticalListSortingStrategy
      : rectSortingStrategy;

  // Shown at once, saved behind; a refusal puts the old order back.
  function reorder(a: string, o: string, block: string[]) {
    const order = serverOrder;
    const next = reorderBlock(order, a, o, block);
    if (!next) return;
    setServerOrder(next);
    startMove(async () => {
      const res = await gqlAction(REORDER_SERVERS, { ids: next });
      if (res.ok) router.refresh();
      else {
        toast.error(res.error);
        setServerOrder(order);
      }
    });
  }

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 220, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  function onDragEnd(event: DragEndEvent) {
    setActiveId(null);
    if (!event.over) return;
    const a = String(event.active.id);
    const o = String(event.over.id);
    if (a === o || !canReorder) return;
    reorder(a, o, [...selected]);
  }

  function onView(next: ListView) {
    const params = new URLSearchParams(window.location.search);
    if (next === "list") params.set("view", "list");
    else params.delete("view");
    const s = params.toString();
    router.replace(s ? `/settings/servers?${s}` : "/settings/servers", {
      scroll: false,
    });
  }

  return (
    <div className="space-y-5">
      {servers.length > 1 && (
        <ServersToolbar
          query={query}
          onQuery={setQuery}
          view={view}
          onView={onView}
          teams={teamFacetOptions(pool.map((s) => s.teams))}
          useCounts={countBy(pool, (s) => s.use)}
          picked={picked}
          onPick={setPicked}
        />
      )}

      <DndContext
        id="dnd-servers-grid"
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={(e: DragStartEvent) => setActiveId(String(e.active.id))}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <SelectionCanvas
          canvasRef={canvasRef}
          marqueeRef={marqueeRef}
          className="space-y-6"
        >
          {shown.length > 0 ? (
            <SortableContext items={shown.map((s) => s.id)} strategy={strategy}>
              <div className={gridClass(view)}>
                {shown.map((s) => (
                  <SortableItem
                    key={s.id}
                    id={s.id}
                    dragging={dragging}
                    locked={!canReorder}
                    dataKind="server"
                    selected={selected.has(s.id)}
                    groupDragging={groupDrag && selected.has(s.id)}
                    onSelect={(e) => onItemClick(s.id, e)}
                  >
                    {({ handle, dragActive }) => (
                      <ServerCard
                        server={s}
                        view={view}
                        dragHandle={canReorder ? handle : undefined}
                        dragActive={dragActive}
                      />
                    )}
                  </SortableItem>
                ))}
              </div>
            </SortableContext>
          ) : (
            <EmptyState
              graphic={<NoMatchingServersArt />}
              title={t("noMatchTitle")}
              description={t("noMatchDescription")}
            />
          )}
        </SelectionCanvas>

        <DragOverlay dropAnimation={DRAG_DROP_ANIMATION}>
          {active ? (
            <DragStack count={groupDrag ? selected.size : 1}>
              <ServerCard server={active} view={view} dragActive />
            </DragStack>
          ) : null}
        </DragOverlay>
      </DndContext>

      <ServerSelectionBar
        picked={chosen}
        onSelectAll={selectAll}
        onClear={clear}
        onCheck={(ids) => ids.forEach(checkOne)}
      />
    </div>
  );
}
