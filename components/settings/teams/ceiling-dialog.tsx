"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "@/lib/nav";
import { gqlAction } from "@/lib/graphql-client";
import { useAction } from "@/lib/use-graphql";
import { MANAGED_CEILING, SINGLE_APP_CEILING } from "@/lib/capabilities";
import { ALL_CAPABILITIES, type Capability } from "@/lib/types/identity";
import type { InstanceTeamDTO } from "@/lib/data/team-lifecycle/list";
import { PermissionPicker } from "@/components/settings/permission-picker";
import { useHasOrigin } from "@/components/teams/team-plan";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const PRESETS = {
  none: null,
  singleApp: SINGLE_APP_CEILING,
  managed: MANAGED_CEILING,
} as const;

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((c) => b.includes(c));

// DEP-278: the most a team's members can hold, owners included.
export function CeilingDialog({
  team,
  onClose,
}: {
  team: InstanceTeamDTO;
  onClose: () => void;
}) {
  const t = useTranslations("teams.lifecycle.admin.ceiling");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, start] = useAction();
  const [caps, setCaps] = React.useState<Capability[] | null>(team.ceiling);
  const hasOrigin = useHasOrigin();
  // The other presets are shapes of a plan; without them "Custom" is what opens the list.
  const presets = (Object.keys(PRESETS) as (keyof typeof PRESETS)[]).filter(
    (k) => hasOrigin || k === "none",
  );
  const preset =
    caps === null
      ? "none"
      : presets.find((k) => PRESETS[k] && same(PRESETS[k], caps));

  function save() {
    start(async () => {
      const res = await gqlAction(
        `mutation ($id: ID!, $caps: [Capability!]) { setTeamCeiling(teamId: $id, capabilities: $caps) }`,
        { id: team.id, caps },
      );
      if (!res.ok) return void toast.error(res.error);
      toast.success(t("saved"));
      router.refresh();
      onClose();
    });
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("title", { team: team.name })}</DialogTitle>
          <DialogDescription className="text-balance">
            {t("description")}
          </DialogDescription>
        </DialogHeader>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label={t("presets")}
        >
          {presets.map((k) => (
            <Button
              key={k}
              type="button"
              size="sm"
              variant={preset === k ? "secondary" : "outline"}
              aria-pressed={preset === k}
              onClick={() => setCaps(PRESETS[k] ? [...PRESETS[k]] : null)}
            >
              {t(`preset.${k}`)}
            </Button>
          ))}
          {(!hasOrigin || (caps !== null && !preset)) && (
            <Button
              type="button"
              size="sm"
              variant={caps !== null && !preset ? "secondary" : "outline"}
              aria-pressed={caps !== null && !preset}
              onClick={() => setCaps((c) => c ?? [...ALL_CAPABILITIES])}
            >
              {t("preset.custom")}
            </Button>
          )}
        </div>
        {caps === null ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-8 text-center text-sm text-balance text-muted-foreground">
            {t("noLimit")}
          </p>
        ) : (
          <PermissionPicker
            collapsible
            capabilities={caps}
            onChange={setCaps}
            unavailable={[]}
            hint={t("pickerHint")}
            scroll
          />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending && <Spinner className="size-4" />}
            {tc("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
