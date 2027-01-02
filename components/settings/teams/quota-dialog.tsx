"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "@/lib/nav";
import { gqlAction } from "@/lib/graphql-client";
import { useAction } from "@/lib/use-graphql";
import type { InstanceTeamDTO } from "@/lib/data/team-lifecycle/list";
import type { TeamQuota } from "@/lib/data/quotas/quota";
import { UnitNumberInput } from "@/components/settings/unit-number-input";
import { useHasOrigin } from "@/components/teams/team-plan";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Each field as typed, and the factor from what the staff types to what the API stores.
const FIELDS = [
  ["cpuMillis", 1000, "cores"],
  ["memoryMb", 1024, "gib"],
  ["diskGb", 1, "gib"],
  ["backupGb", 1, "gib"],
  ["maxApps", 1, "count"],
  ["maxDatabases", 1, "count"],
  ["pids", 1, "count"],
  ["bandwidthMbit", 1, "mbit"],
] as const;

// The rest belongs to a plan.
const LIMITS = ["cpuMillis", "memoryMb", "diskGb", "maxApps", "maxDatabases"];

export const quotaFields = (hasOrigin: boolean) =>
  FIELDS.filter(([k]) => hasOrigin || LIMITS.includes(k));

/** A Deplo with Origin sells plans, a standard one sets limits. */
export function useQuotaWords() {
  return useTranslations(
    useHasOrigin()
      ? "teams.lifecycle.admin.quota"
      : "teams.lifecycle.admin.limits",
  );
}

type Draft = Record<(typeof FIELDS)[number][0] | "upgradeUrl", string>;

export const toDraft = (q: TeamQuota | null) =>
  Object.fromEntries([
    ...FIELDS.map(([k, factor]) => [
      k,
      q?.[k] == null ? "" : String(q[k] / factor),
    ]),
    ["upgradeUrl", q?.upgradeUrl ?? ""],
  ]) as Draft;

/** Everything blank is no limit, the same as removing them. */
export function fromDraft(d: Draft): TeamQuota | null {
  if (Object.values(d).every((v) => !v.trim())) return null;
  const q = { upgradeUrl: d.upgradeUrl.trim() || null } as TeamQuota;
  for (const [k, factor] of FIELDS)
    q[k] = d[k].trim() === "" ? null : Math.round(Number(d[k]) * factor);
  return q;
}

export function QuotaDialog({
  team,
  onClose,
}: {
  team: InstanceTeamDTO;
  onClose: () => void;
}) {
  const t = useTranslations("teams.lifecycle.admin.quota");
  const words = useQuotaWords();
  const hasOrigin = useHasOrigin();
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, start] = useAction();
  const [draft, setDraft] = React.useState(() => toDraft(team.quota));

  function save(quota: TeamQuota | null) {
    start(async () => {
      const res = await gqlAction(
        `mutation ($id: ID!, $q: TeamQuotaInput) { setTeamQuota(teamId: $id, quota: $q) { upgradeUrl } }`,
        { id: team.id, q: quota },
      );
      if (!res.ok) return void toast.error(res.error);
      toast.success(quota ? words("saved") : words("removed"));
      router.refresh();
      onClose();
    });
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{words("title", { team: team.name })}</DialogTitle>
          <DialogDescription className="text-balance">
            {words("description")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {quotaFields(hasOrigin).map(([k, , unit]) => (
            <div key={k} className="flex items-center justify-between gap-4">
              <Label htmlFor={`quota-${k}`}>{t(`field.${k}`)}</Label>
              <UnitNumberInput
                id={`quota-${k}`}
                min={0}
                max={1_000_000}
                value={draft[k]}
                onChange={(v) => setDraft((d) => ({ ...d, [k]: v }))}
                unit={t(`unit.${unit}`)}
                wide
              />
            </div>
          ))}
          {hasOrigin && (
            <div className="space-y-1.5">
              <Label htmlFor="quota-upgradeUrl">{t("field.upgradeUrl")}</Label>
              <Input
                id="quota-upgradeUrl"
                type="url"
                maxLength={2048}
                value={draft.upgradeUrl}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, upgradeUrl: e.target.value }))
                }
              />
            </div>
          )}
          <p className="text-xs text-balance text-muted-foreground">
            {words("blankHint")}
          </p>
        </div>
        <DialogFooter>
          {team.quota && (
            <Button
              variant="outline"
              className="sm:me-auto"
              onClick={() => save(null)}
              disabled={pending}
            >
              {words("remove")}
            </Button>
          )}
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button onClick={() => save(fromDraft(draft))} disabled={pending}>
            {pending && <Spinner className="size-4" />}
            {tc("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
