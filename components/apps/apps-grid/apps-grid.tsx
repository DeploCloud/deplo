"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  useOverviewSlide,
  skeletonHandoff,
} from "@/components/shared/cards-slide";
import { usePathname } from "@/lib/nav";
import { useOverviewAppStates } from "./overview-runtime";
import { StaticGrid } from "./static-grid";
import { SortableGrid } from "./sortable-grid";
import type { AppsGridProps, GridProps } from "./grid-contract";
import { useOverviewView } from "../overview-view";

export function AppsGrid(props: AppsGridProps) {
  const [deleted, setDeleted] = React.useState<ReadonlySet<string>>(new Set());
  const hide = React.useCallback(
    (ids: string[]) => setDeleted((prev) => new Set([...prev, ...ids])),
    [],
  );
  const unhide = React.useCallback((ids: string[]) => {
    setDeleted((prev) => {
      if (!ids.some((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      ids.forEach((id) => next.delete(id));
      return next;
    });
  }, []);
  const visibleServices = props.services.filter((p) => !deleted.has(p.id));
  const liveStates = useOverviewAppStates(visibleServices, props.initialStates);
  const { view } = useOverviewView(props.view);
  const grid: GridProps = {
    ...props,
    view,
    services: visibleServices,
    folders: props.folders.filter((f) => !deleted.has(f.id)),
    projects: props.projects.filter((p) => !deleted.has(p.id)),
    liveStates,
    onDeleted: hide,
    onRestored: unhide,
  };
  const open = props.openFolder ?? props.openProject;
  const slide = useOverviewSlide({
    page: usePathname(),
    key: open?.id ?? "",
    depth: open ? props.folderPath.length : 0,
  });
  const [handoff] = React.useState(skeletonHandoff);
  const search = useSearchParams().toString();
  const [leaving, setLeaving] = React.useState<{ to: string; from: string }>();

  // The cards leave as soon as a drill link is clicked; the remount on arrival brings the new ones in.
  function onClick(e: React.MouseEvent) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
      return;
    const a = (e.target as HTMLElement).closest("a[href]");
    if (!(a instanceof HTMLAnchorElement) || a.target) return;
    if (a.pathname !== location.pathname || a.search === location.search)
      return;
    const to = a.closest("[data-folder-trail]")
      ? "leave-back"
      : "leave-forward";
    setLeaving({ to, from: search });
  }

  return (
    <div
      className="contents"
      data-cards={leaving?.from === search ? leaving.to : slide}
      style={handoff}
      onClick={onClick}
    >
      {!props.canReorder && !props.canMoveApps ? (
        <StaticGrid {...grid} />
      ) : (
        <SortableGrid {...grid} />
      )}
    </div>
  );
}
