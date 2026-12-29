"use client";

import * as React from "react";
import { FolderTree, Search, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  importableOf,
  isEmptyProject,
  type Placement,
  type PlanProject,
  type PlanService,
  type ServerChoice,
} from "../types";
import { EnvironmentRows } from "./environment-rows";
import { BuildSelect } from "./placement-selects";
import type { PortConflict } from "./port-conflict-row";
import { Row } from "./row";
import { useTreeSearch } from "./search";
import {
  countLabel,
  sweepable,
  placeAll,
  shared,
  tickAll,
  tristate,
} from "./selection";

export function MigrationTree({
  projects,
  chosen,
  onChange,
  servers,
  buildServers,
  placements,
  onPlacementsChange,
  portConflicts,
  showPorts,
}: {
  projects: PlanProject[];
  chosen: Set<string>;
  onChange: (next: Set<string>) => void;
  servers: ServerChoice[];
  buildServers: ServerChoice[];
  placements: Record<string, Placement>;
  onPlacementsChange: (next: Record<string, Placement>) => void;
  portConflicts: Record<string, PortConflict>;
  showPorts: boolean;
}) {
  const t = useTranslations("migrations.tree");
  const { query, setQuery, shown, isOpen, toggleOpen } =
    useTreeSearch(projects);

  const showBuild = buildServers.some((s) => s.buildOnly);

  const all = React.useMemo(() => projects.flatMap(importableOf), [projects]);

  function set(services: PlanService[], on: boolean) {
    onChange(tickAll(chosen, services, on));
  }

  function pickProject(id: string, on: boolean) {
    const next = new Set(chosen);
    if (on) next.add(id);
    else next.delete(id);
    onChange(next);
  }

  function place(serviceIds: string[], patch: Partial<Placement>) {
    onPlacementsChange(placeAll(placements, serviceIds, patch));
  }

  const rows = projects.filter((p) => !shown || shown.projects.has(p.sourceId));

  const buildIds = all.filter((x) => x.buildsFromSource).map((x) => x.sourceId);
  const commonBuild = shared(
    buildIds.map((id) => placements[id]?.buildServerId),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[11rem] flex-1 basis-full sm:basis-auto">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search")}
            aria-label={t("searchLabel")}
            className="pr-9 pl-9"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("clearSearch")}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {showBuild && (
            <SimpleTooltip content={t("buildAllHint")}>
              <span className="inline-flex">
                <BuildSelect
                  servers={buildServers}
                  value={buildIds.length === 0 ? undefined : commonBuild}
                  onChange={(v) => place(buildIds, { buildServerId: v })}
                  placeholder={t("buildAll")}
                  label={t("buildAllLabel")}
                  className="h-9 w-44"
                />
              </span>
            </SimpleTooltip>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground backdrop-blur-lg">
          {t("noMatch", { query })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border backdrop-blur-lg">
          <div className="min-w-[32rem]">
            <div className="max-h-[28rem] divide-y divide-border/60 overflow-y-auto">
              {rows.map((p) => {
                const pickable = importableOf(p);
                const on = pickable.filter((s) =>
                  chosen.has(s.sourceId),
                ).length;
                const empty = isEmptyProject(p);
                return (
                  <React.Fragment key={p.sourceId}>
                    <Row
                      id={`imp-p-${p.sourceId}`}
                      depth={0}
                      label={p.name}
                      mark={
                        <FolderTree className="size-3.5 text-muted-foreground" />
                      }
                      meta={
                        empty
                          ? t("emptyProject")
                          : countLabel(t, on, pickable.length)
                      }
                      expandable
                      expanded={isOpen(p.sourceId)}
                      onToggleExpand={() => toggleOpen(p.sourceId)}
                      checked={
                        empty
                          ? chosen.has(p.sourceId)
                          : tristate(on, sweepable(pickable, chosen))
                      }
                      disabled={!empty && pickable.length === 0}
                      onCheckedChange={(v) =>
                        empty ? pickProject(p.sourceId, v) : set(pickable, v)
                      }
                      showBuild={showBuild}
                      status={
                        p.exists ? (
                          <Badge variant="info">{t("status.exists")}</Badge>
                        ) : null
                      }
                    />
                    {isOpen(p.sourceId) &&
                      p.environments
                        .filter(
                          (e) => !shown || shown.environments.has(e.sourceId),
                        )
                        .map((e) => (
                          <EnvironmentRows
                            key={e.sourceId}
                            environment={e}
                            hidden={shown ? shown.services : null}
                            chosen={chosen}
                            expanded={isOpen(e.sourceId)}
                            onToggleExpand={() => toggleOpen(e.sourceId)}
                            onSet={set}
                            showBuild={showBuild}
                            servers={servers}
                            buildServers={buildServers}
                            placements={placements}
                            onPlace={place}
                            portConflicts={portConflicts}
                            showPorts={showPorts}
                          />
                        ))}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
