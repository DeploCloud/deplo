"use client";

import * as React from "react";
import { useFlatPathname, useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { animate, useReducedMotionConfig } from "motion/react";
import { ChevronDown, GripVertical, Plus, Settings } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { leavePage } from "@/components/apps/unsaved-changes-guard";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { lazyFile, whenIdle } from "@/components/shared/on-demand";
import { CreateTeamDialog } from "@/components/teams/create-team-dialog";
import { useCanCreateTeam } from "@/components/teams/team-plan";
import { gqlAction } from "@/lib/graphql-client";
import { teamSwitchDestination } from "@/lib/ui/team-switch";
import { withTeam } from "@/lib/team-path";
import { EASE_OUT } from "@/components/motion/presets";
import { cn } from "@/lib/utils";
import type { Role } from "@/lib/types/identity";
import type { TeamIdentity, TeamSummary } from "@/lib/types/team";
import type { DragHandle } from "./team-drag";

const drag = lazyFile(() => import("./team-drag"));

export function TeamSwitcher({
  team,
  teams,
}: {
  team: TeamIdentity;
  teams: TeamSummary[];
}) {
  const t = useTranslations("shell.teams");
  const router = useRouter();
  const pathname = useFlatPathname();
  const [open, setOpen] = React.useState(false);
  const [, startReorder] = React.useTransition();
  const [draggedIds, setDraggedIds] = React.useState<string[] | null>(null);
  const order = React.useMemo(() => {
    if (!draggedIds) return teams;
    const byId = new Map(teams.map((t) => [t.id, t]));
    const picked = draggedIds
      .map((id) => byId.get(id))
      .filter((t): t is TeamSummary => Boolean(t));
    const seen = new Set(picked.map((t) => t.id));
    return [...picked, ...teams.filter((t) => !seen.has(t.id))];
  }, [teams, draggedIds]);
  const sortable = order.length > 1;
  // Read as the menu opens: rows never change under a pointer when the file lands later.
  const [dragging, setDragging] = React.useState(drag.now);
  React.useEffect(() => {
    if (sortable) return whenIdle(() => void drag.load().catch(() => {}));
  }, [sortable]);

  function reorder(next: string[]) {
    const previous = draggedIds;
    setDraggedIds(next);
    startReorder(async () => {
      const res = await gqlAction(
        `mutation($teamIds: [ID!]!) { reorderMyTeams(teamIds: $teamIds) }`,
        { teamIds: next },
      );
      if (res.ok) router.refresh();
      else {
        setDraggedIds(previous);
        toast.error(res.error);
      }
    });
  }
  const [createOpen, setCreateOpen] = React.useState(false);
  const canCreate = useCanCreateTeam();

  function switchTo(target: TeamSummary, to?: string) {
    const dest = withTeam(to ?? teamSwitchDestination(pathname), target.slug);
    if (dest === window.location.pathname + window.location.search) return;
    leavePage(() => router.replace(dest));
  }

  const row = (t: TeamSummary, handle?: DragHandle) => (
    <TeamRow
      key={t.id}
      team={t}
      active={t.id === team.id}
      drag={handle}
      onSelect={() => switchTo(t)}
      onEdit={() => {
        setOpen(false);
        switchTo(t, "/settings");
      }}
    />
  );

  return (
    <>
      <DropdownMenu
        open={open}
        onOpenChange={(next) => {
          if (next) setDragging(drag.now);
          setOpen(next);
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm hover:bg-accent max-md:h-11 max-md:text-[15px]"
          >
            <TeamAvatar name={team.name} avatarUrl={team.avatarUrl} size="md" />
            <TeamName name={team.name} />
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>{t("title")}</DropdownMenuLabel>
          {sortable && dragging ? (
            <dragging.TeamDrag
              ids={order.map((t) => t.id)}
              onReorder={reorder}
              row={(id, handle) =>
                row(
                  order.find((t) => t.id === id)!,
                  handle,
                )
              }
            />
          ) : (
            order.map((t) => row(t))
          )}
          {canCreate && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="cursor-pointer"
                onSelect={() => setCreateOpen(true)}
              >
                <Plus className="size-4" />
                {t("create")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {canCreate && (
        <CreateTeamDialog open={createOpen} onOpenChange={setCreateOpen} />
      )}
    </>
  );
}

function TeamRow({
  team,
  active,
  drag,
  onSelect,
  onEdit,
}: {
  team: TeamSummary;
  active: boolean;
  drag?: DragHandle;
  onSelect: () => void;
  onEdit: () => void;
}) {
  const t = useTranslations("shell.teams");
  return (
    <DropdownMenuItem
      ref={drag?.ref}
      style={drag?.style}
      className={cn(
        "group relative cursor-pointer overflow-hidden",
        active && "bg-secondary",
        drag?.dragging && "z-10 opacity-80",
      )}
      onSelect={onSelect}
    >
      <span className="flex w-full items-center gap-2">
        <TeamAvatar name={team.name} avatarUrl={team.avatarUrl} size="sm" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{team.name}</span>
          <span className="text-xs text-muted-foreground capitalize">
            {t("summary", {
              role: t.has(`role.${team.role as Role}`)
                ? t(`role.${team.role as Role}`)
                : team.role,
              count: team.memberCount,
            })}
          </span>
        </span>
        <span className="ml-auto flex items-center gap-1">
          {drag && (
            <span
              {...drag.grip}
              onClick={(e) => e.stopPropagation()}
              aria-label={t("reorder", { name: team.name })}
              className="cursor-grab text-muted-foreground opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 active:cursor-grabbing"
            >
              <GripVertical className="size-3.5" />
            </span>
          )}
          {team.canManage && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEdit();
              }}
              aria-label={t("settingsFor", { name: team.name })}
              className={cn(
                "cursor-pointer rounded-md p-0.5 text-muted-foreground transition-opacity hover:text-foreground",
                !active &&
                  "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
              )}
            >
              <Settings className="size-3" />
            </button>
          )}
        </span>
      </span>
    </DropdownMenuItem>
  );
}

const SLIDE_MS = 250;

// A team switch mounts a new switcher (the [team] layout is a new subtree), so the width to slide from outlives it.
let lastNameWidth: number | null = null;

function TeamName({ name }: { name: string }) {
  const outer = React.useRef<HTMLSpanElement>(null);
  const inner = React.useRef<HTMLSpanElement>(null);
  const shown = React.useRef<number | null>(lastNameWidth);
  const still = useReducedMotionConfig();

  React.useLayoutEffect(() => {
    const el = outer.current;
    const to = inner.current?.offsetWidth ?? 0;
    const from = shown.current;
    shown.current = to;
    lastNameWidth = to;
    if (!el || still || from === null || Math.abs(from - to) < 1) return;
    let done = false;
    const release = () => {
      el.style.removeProperty("width");
      el.style.removeProperty("overflow");
    };
    el.style.overflow = "hidden";
    el.style.width = `${from}px`;
    const slide = animate(
      el,
      { width: [from, to] },
      { duration: SLIDE_MS / 1000, ease: EASE_OUT },
    );
    void slide.then(() => {
      done = true;
      release();
    });
    return () => {
      slide.stop();
      release();
      // An interrupted slide (or StrictMode's re-run) starts again from where it was.
      if (!done) shown.current = from;
    };
  }, [name, still]);

  return (
    <span ref={outer} className="flex">
      <span ref={inner} className="max-w-40 shrink-0 truncate font-medium">
        {name}
      </span>
    </span>
  );
}
