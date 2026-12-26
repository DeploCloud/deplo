"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AnimatedHeight } from "@/components/shared/animated-height";
import type { SourceKind } from "@/components/settings/migrations/sources";
import { Label } from "@/components/ui/label";
import { gql, gqlAction } from "@/lib/graphql-client";
import { Spinner } from "@/components/ui/spinner";

const SOURCE = /* GraphQL */ `
  query DataRecopySource($kind: WorkloadKind!, $id: ID!) {
    dataRecopySource(kind: $kind, id: $id) {
      runId
      sourceUrl
      platform
      sourceKind
      sourceId
      sourceName
    }
  }
`;

const PLAN = /* GraphQL */ `
  mutation PlanRecopy($input: MigrationSourceInput!, $runId: ID!) {
    planMigrationDataMove(input: $input, runId: $runId) {
      sourceId
      sourceName
      targetName
      running
      sourceReachable
      volumes {
        sourceVolume
        targetVolume
        mountPath
      }
      notes
    }
  }
`;

const MOVE = /* GraphQL */ `
  mutation MoveOneServiceData(
    $input: MigrationSourceInput!
    $runId: ID!
    $sourceKind: String!
    $sourceId: ID!
  ) {
    moveMigrationItemData(
      input: $input
      runId: $runId
      sourceKind: $sourceKind
      sourceId: $sourceId
    ) {
      moved
      failed
      notes
    }
  }
`;

interface Source {
  runId: string;
  sourceUrl: string;
  platform: SourceKind;
  sourceKind: string;
  sourceId: string;
  sourceName: string;
}

interface PlanService {
  sourceId: string;
  sourceName: string;
  targetName: string;
  running: boolean;
  sourceReachable: boolean;
  volumes: {
    sourceVolume: string;
    targetVolume: string;
    mountPath: string;
  }[];
  notes: string[];
}

export function RecopyDataDialog({
  open,
  onOpenChange,
  kind,
  id,
  name,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kind: "app" | "database";
  id: string;
  name: string;
}) {
  const t = useTranslations("shared.recopy");
  const tc = useTranslations("common");
  const tSource = useTranslations("migrations.source");
  const router = useRouter();
  const [source, setSource] = React.useState<Source | null | undefined>(
    undefined,
  );
  const [loading, setLoading] = React.useState(false);
  const [apiKey, setApiKey] = React.useState("");
  const [plan, setPlan] = React.useState<PlanService | null>(null);
  const [copying, setCopying] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let alive = true;
    void gql<{ dataRecopySource: Source | null }>(SOURCE, { kind, id })
      .then((d) => alive && setSource(d.dataRecopySource))
      .catch((e: Error) => {
        if (!alive) return;
        toast.error(e.message);
        onOpenChange(false);
      });
    return () => {
      alive = false;
    };
  }, [open, onOpenChange, kind, id]);

  const panel = tSource(`${source?.platform ?? "unknown"}.name`);
  const connect = source
    ? { url: source.sourceUrl, apiKey, kind: source.platform }
    : null;

  function close() {
    onOpenChange(false);
    setApiKey("");
    setPlan(null);
    setSource(undefined);
  }

  function readPlan(e: React.FormEvent) {
    e.preventDefault();
    if (!source || !apiKey.trim() || loading) return;
    setLoading(true);
    void gql<{ planMigrationDataMove: PlanService[] }>(PLAN, {
      input: connect,
      runId: source.runId,
    })
      .then((d) => {
        const mine = d.planMigrationDataMove.find(
          (s) => s.sourceId === source.sourceId,
        );
        if (!mine)
          toast.error(t("nothingLeft", { panel, name: source.sourceName }));
        setPlan(mine ?? null);
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false));
  }

  function copy() {
    if (!source || copying) return;
    setCopying(true);
    void (async () => {
      const res = await gqlAction<
        { moveMigrationItemData: { moved: number; failed: number } },
        { moved: number; failed: number }
      >(
        MOVE,
        {
          input: connect,
          runId: source.runId,
          sourceKind: source.sourceKind,
          sourceId: source.sourceId,
        },
        (d) => d.moveMigrationItemData,
      );
      setCopying(false);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const { moved = 0, failed = 0 } = res.data ?? {};
      if (failed > 0) toast.error(t("failed", { count: failed }));
      else toast.success(t("copied", { count: moved, name }));
      close();
      router.refresh();
    })();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(o) : close())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {source
              ? t.rich("description", {
                  name: source.sourceName,
                  strong: (c) => <strong>{c}</strong>,
                })
              : t("descriptionLoading")}
          </DialogDescription>
        </DialogHeader>

        <AnimatedHeight
          className="grid grid-cols-[minmax(0,1fr)] gap-4"
          scroll={false}
        >
          {source === null ? (
            <p className="text-sm text-muted-foreground">
              {t("notMigrated", { name })}
            </p>
          ) : null}

          {source && !plan ? (
            <form className="grid gap-4" onSubmit={readPlan}>
              <div className="space-y-2">
                <Label htmlFor="recopy-key">{t("token", { panel })}</Label>
                <Input
                  id="recopy-key"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  autoFocus
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("tokenHint", { url: source.sourceUrl })}
                </p>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={close}>
                  {tc("cancel")}
                </Button>
                <Button type="submit" disabled={!apiKey.trim() || loading}>
                  {loading ? <Spinner className="size-4" /> : null}
                  {tc("continue")}
                </Button>
              </DialogFooter>
            </form>
          ) : null}

          {plan ? (
            <div className="grid gap-4">
              <div className="space-y-1 text-sm">
                {plan.volumes.length === 0 ? (
                  <p className="text-muted-foreground">
                    {t("noVolumes", { panel, name: plan.sourceName })}
                  </p>
                ) : (
                  plan.volumes.map((v) => (
                    <div
                      key={`${v.sourceVolume}->${v.targetVolume}`}
                      className="flex items-baseline justify-between gap-3 font-mono text-xs"
                    >
                      <span className="truncate">{v.sourceVolume}</span>
                      <span className="shrink-0 text-muted-foreground">
                        {v.mountPath}
                      </span>
                    </div>
                  ))
                )}
              </div>
              {!plan.sourceReachable && (
                <p className="flex items-start gap-2 text-sm text-[var(--warning)]">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                  {t("unreachable")}
                </p>
              )}
              {plan.notes.map((n) => (
                <p key={n} className="text-xs text-muted-foreground">
                  {n}
                </p>
              ))}
              <DialogFooter>
                <Button variant="outline" onClick={() => setPlan(null)}>
                  {tc("back")}
                </Button>
                <Button
                  onClick={copy}
                  disabled={
                    copying ||
                    plan.volumes.length === 0 ||
                    !plan.sourceReachable
                  }
                >
                  {copying ? <Spinner className="size-4" /> : null}
                  {tc("copy")}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </AnimatedHeight>
      </DialogContent>
    </Dialog>
  );
}
