"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { CircleDot, HardDrive, PlugZap, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useCardSelection } from "@/components/shared/use-card-selection";
import {
  SelectableCard,
  SelectionBar,
  SelectionCanvas,
  useSelectionShortcuts,
} from "@/components/shared/card-selection";
import { ListToolbar, type ListView } from "@/components/shared/list-toolbar";
import { countBy, inAny } from "@/components/shared/facet-filtering";
import { OptimisticList } from "@/components/shared/optimistic-list";
import {
  PendingCards,
  usePendingCreate,
} from "@/components/shared/pending-create";
import { DestinationCard } from "@/components/storage/destination-card";
import { DestinationsTable } from "@/components/storage/destinations-table";
import {
  firstLine,
  type DestinationCardView,
} from "@/components/storage/destination-actions";
import {
  firstProblem,
  probeDestinations,
  withProbe,
} from "@/lib/backups/destination-probe";
import { gqlAction } from "@/lib/graphql-client";
import type { DestinationStatus } from "@/lib/types/backup";
import { NoMatchingDestinationsArt } from "@/components/art/data";

type Live = Pick<
  DestinationCardView,
  "status" | "lastTestError" | "lastTestAt" | "freeBytes" | "totalBytes"
>;

const STATUSES: DestinationStatus[] = ["connected", "error", "unverified"];

export function DestinationsView({
  destinations,
  canManage,
  createButton,
}: {
  destinations: DestinationCardView[];
  canManage: boolean;
  createButton: React.ReactNode;
}) {
  const t = useTranslations("backups");
  const ts = useTranslations("shared.status");
  const tc = useTranslations("common");
  const { pending } = usePendingCreate();
  const [query, setQuery] = React.useState("");
  const [kinds, setKinds] = React.useState<string[]>([]);
  const [statuses, setStatuses] = React.useState<string[]>([]);
  const [view, setView] = React.useState<ListView>("grid");
  const [live, setLive] = React.useState<Record<string, Live>>({});
  const router = useRouter();

  React.useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    void probeDestinations().then((rows) => {
      if (cancelled || !rows) return;
      setLive(
        Object.fromEntries(
          rows.map((d) => [
            d.id,
            {
              status: d.status,
              lastTestError: d.lastTestError,
              lastTestAt: d.lastTestAt,
              freeBytes: d.freeBytes,
              totalBytes: d.totalBytes,
            },
          ]),
        ),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [canManage]);

  const fresh = destinations.map((d) => withProbe(d, live[d.id]));
  const q = query.trim().toLowerCase();
  const filtered = fresh.filter((d) => {
    if (!inAny(kinds, [d.kind])) return false;
    if (!inAny(statuses, [d.status])) return false;
    if (!q) return true;
    return [d.name, d.serverName, d.bucket, d.endpoint, d.resolvedPath].some(
      (v) => v?.toLowerCase().includes(q),
    );
  });

  const visibleIds = filtered.map((d) => d.id);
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
  const selectionCount = selectedIds.length;
  const [bulkRemoveOpen, setBulkRemoveOpen] = React.useState(false);
  useSelectionShortcuts({
    count: selectionCount,
    selectAll,
    clear: clearSelection,
    onDelete: canManage ? () => setBulkRemoveOpen(true) : undefined,
  });

  const n = { count: selectionCount };

  async function bulkRun<T>(
    mutation: string,
    vars: (id: string) => Record<string, unknown>,
    success: string,
    problemIn: (data: T | undefined) => string | null = () => null,
  ) {
    const results = await Promise.all(
      selectedIds.map((id) => gqlAction<T>(mutation, vars(id))),
    );
    router.refresh();
    const error = firstProblem(results, problemIn);
    if (error) {
      toast.error(error);
      return { ok: false as const, error };
    }
    toast.success(success);
    clearSelection();
    return { ok: true as const, data: undefined };
  }

  return (
    <div className="space-y-4">
      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder={t("destinationPicker.search")}
        facets={[
          {
            id: "kind",
            label: t("columns.kind"),
            icon: HardDrive,
            options: [
              { value: "server", label: t("create.server") },
              { value: "s3", label: t("create.s3") },
            ],
            values: kinds,
            counts: countBy(fresh, (d) => d.kind),
            onChange: setKinds,
          },
          {
            id: "status",
            label: t("columns.status"),
            icon: CircleDot,
            options: STATUSES.map((s) => ({ value: s, label: ts(s) })),
            values: statuses,
            counts: countBy(fresh, (d) => d.status),
            onChange: setStatuses,
          },
        ]}
        view={view}
        onView={setView}
        listLabel={t("view.tableView")}
        action={createButton}
      />

      <SelectionCanvas canvasRef={canvasRef} marqueeRef={marqueeRef}>
        {filtered.length === 0 && pending.length === 0 ? (
          <EmptyState
            graphic={<NoMatchingDestinationsArt />}
            title={t("destinations.noMatchTitle")}
            description={t("destinations.noMatchDescription")}
          />
        ) : view === "list" ? (
          <DestinationsTable
            destinations={filtered}
            canManage={canManage}
            selected={selected}
            onSelect={onItemClick}
          />
        ) : (
          <div className="deplo-cards grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <OptimisticList>
              {filtered.map((dest) => (
                <SelectableCard
                  key={dest.id}
                  id={dest.id}
                  selected={selected.has(dest.id)}
                  onSelect={(e) => onItemClick(dest.id, e)}
                >
                  <DestinationCard dest={dest} canManage={canManage} />
                </SelectableCard>
              ))}
            </OptimisticList>
            <PendingCards />
          </div>
        )}
      </SelectionCanvas>

      <SelectionBar
        count={selectionCount}
        onSelectAll={selectAll}
        onClear={clearSelection}
      >
        {canManage && (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void bulkRun<{
                  testDestination: { report: { ok: boolean; error: string } };
                }>(
                  `mutation($id: ID!) { testDestination(id: $id) { report { ok error } } }`,
                  (id) => ({ id }),
                  t("destinations.tested", n),
                  (data) =>
                    data && !data.testDestination.report.ok
                      ? firstLine(data.testDestination.report.error) ||
                        t("destination.unreachable")
                      : null,
                )
              }
            >
              <PlugZap className="size-4" />
              {t("destination.test")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => setBulkRemoveOpen(true)}
            >
              <Trash2 className="size-4" />
              {tc("remove")}
            </Button>
          </>
        )}
      </SelectionBar>

      <ConfirmAction
        open={bulkRemoveOpen}
        onOpenChange={setBulkRemoveOpen}
        title={t("destinations.removeTitle", n)}
        description={t("destinations.removeDescription", n)}
        consequence={t("destinations.removeConsequence")}
        confirmLabel={t("destinations.removeConfirm", n)}
        onConfirm={() =>
          bulkRun(
            `mutation($id: ID!) { deleteDestination(id: $id) }`,
            (id) => ({ id }),
            t("destinations.removed", n),
          )
        }
      />
    </div>
  );
}
