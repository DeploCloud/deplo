"use client";

import * as React from "react";
import { RotateCcw, Cpu } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import type { ResourceLimits } from "@/lib/types/container";
import {
  type ResourceLimitsForm as FormState,
  type ResourceSize,
  EMPTY_RESOURCE_FORM,
  resourcesToForm,
  formToLimitsInput,
  serializeResourceForm,
} from "@/lib/apps/resource-limits-model";
import { gqlAction } from "@/lib/graphql-client";
import { AdvancedLimits } from "./advanced-limits";
import { HeadlineLimits } from "./headline-limits";
import { SizeTiles, type HostInfo } from "./host-capacity";
import { useLiveUsage, type UsageSample } from "./use-live-usage";

export function ResourceLimitsForm({
  kind,
  id,
  resources,
  isComposeStack = false,
  host,
  usage,
  canProtectFromOom,
}: {
  kind: "app" | "database";
  id: string;
  resources: ResourceLimits | null;
  isComposeStack?: boolean;
  host: HostInfo | null;
  usage: UsageSample[] | null;
  canProtectFromOom: boolean;
}) {
  const noun = kind === "app" ? "app" : "database";
  const mutation =
    kind === "app" ? "updateAppResources" : "updateDatabaseResources";
  const draft = useSavedDraft(resourcesToForm(resources), {
    anchor: "resource-limits",
    save: (form) =>
      gqlAction(
        `mutation($id: String!, $limits: ResourceLimitsInput!) {
           ${mutation}(id: $id, limits: $limits) { id }
         }`,
        { id, limits: formToLimitsInput(form) },
      ),
  });
  const form = draft.value;
  const setForm = draft.set;

  const set = (k: keyof FormState) => (v: string) =>
    setForm((f) => ({ ...f, [k]: v }));
  const setSize = (s: ResourceSize | null) =>
    setForm((f) => ({
      ...f,
      memoryMb: s ? String(s.memoryMb) : "",
      cpuCores: s ? String(s.cpuCores) : "",
    }));

  const live = useLiveUsage({ kind, id, usage });

  const hostCap =
    host && (host.memoryMb > 0 || host.cpuCores > 0) ? host : null;

  const clearDisabled =
    serializeResourceForm(form) === serializeResourceForm(EMPTY_RESOURCE_FORM);

  return (
    <Card id="resource-limits">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Cpu className="size-4 text-muted-foreground" />
          Resource limits
          <ChangedDot show={draft.dirty} />
        </CardTitle>
        <CardDescription>
          {isComposeStack ? (
            <>
              Cap how much of the host each service of this stack can use. Empty
              means no limit; a service&apos;s own compose limit wins.
            </>
          ) : (
            <>
              Cap how much of the host this {noun} can use. Empty means no
              limit.
            </>
          )}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3">
        <SizeTiles form={form} hostCap={hostCap} onSelect={setSize} />

        <HeadlineLimits
          form={form}
          set={set}
          hostCap={hostCap}
          usage={live}
          noun={noun}
          onApplySuggestion={setSize}
        />

        <AdvancedLimits
          form={form}
          set={set}
          canProtectFromOom={canProtectFromOom}
        />
      </CardContent>

      <CardFooter className="justify-between border-t border-border pt-4">
        <p className="text-sm text-muted-foreground">
          {kind === "app"
            ? "Applied on the next deploy."
            : "Applied on the next redeploy."}
        </p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setForm({ ...EMPTY_RESOURCE_FORM })}
          disabled={clearDisabled}
        >
          <RotateCcw className="size-4" />
          Clear all
        </Button>
      </CardFooter>
    </Card>
  );
}
