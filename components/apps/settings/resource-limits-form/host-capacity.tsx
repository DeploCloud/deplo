"use client";

import {
  LoadingText,
  useSettingsLoading,
} from "@/components/apps/settings/settings-loading";
import { Server, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  type ResourceLimitsForm as FormState,
  type ResourceSize,
  type ResourcePresetKey,
  RESOURCE_PRESETS,
  activeResourcePreset,
  sizeFitsHost,
  fmtMemMb,
  fmtCpu,
} from "@/lib/apps/resource-limits-model";
import { cn } from "@/lib/utils";

export interface HostInfo extends ResourceSize {
  name: string;
}

function SizeTile({
  label,
  sub,
  selected,
  disabled,
  onSelect,
}: {
  label: string;
  sub: string[];
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex h-full w-full flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-left transition-colors",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:outline-none",
        "disabled:pointer-events-none disabled:opacity-50",
        selected
          ? "border-primary bg-primary-wash ring-1 ring-primary/60"
          : "border-border hover:border-foreground/20",
      )}
    >
      <span className="text-sm font-medium">{label}</span>
      {sub.map((line) => (
        <span
          key={line}
          className="text-xs whitespace-nowrap text-muted-foreground"
        >
          {line}
        </span>
      ))}
    </button>
  );
}

export function SizeTiles({
  form,
  hostCap,
  onSelect,
}: {
  form: FormState;
  hostCap: HostInfo | null;
  onSelect: (size: ResourceSize | null) => void;
}) {
  const t = useTranslations("appSettings.resources");
  const loading = useSettingsLoading();
  const uncapped = !loading && form.memoryMb === "" && form.cpuCores === "";
  const activePreset = loading ? null : activeResourcePreset(form);
  return (
    <div
      role="radiogroup"
      aria-label={t("size")}
      className="grid grid-cols-3 gap-2 sm:grid-cols-6"
    >
      <SizeTile
        label={t("noLimit")}
        sub={[t("uncapped")]}
        selected={uncapped}
        onSelect={() => onSelect(null)}
      />
      {RESOURCE_PRESETS.map((p) => {
        const fits = sizeFitsHost(p, hostCap);
        const tile = (
          <SizeTile
            key={p.key}
            label={t(`presets.${p.key}`)}
            sub={[fmtMemMb(p.memoryMb), fmtCpu(p.cpuCores)]}
            selected={activePreset?.key === p.key}
            disabled={!fits}
            onSelect={() => onSelect(p)}
          />
        );
        if (fits) return tile;
        return (
          <SimpleTooltip
            key={p.key}
            content={t("hostHas", {
              host: hostCap!.name,
              memory: fmtMemMb(hostCap!.memoryMb),
              cpu: fmtCpu(hostCap!.cpuCores),
            })}
          >
            <span className="block">{tile}</span>
          </SimpleTooltip>
        );
      })}
    </div>
  );
}

export function HostSummaryCell({
  hostCap,
  suggestion,
  peak,
  onApplySuggestion,
}: {
  hostCap: HostInfo | null;
  suggestion: (ResourceSize & { key: ResourcePresetKey }) | null;
  peak: ResourceSize | null;
  onApplySuggestion: (size: ResourceSize) => void;
}) {
  const t = useTranslations("appSettings.resources");
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border p-4 sm:col-span-2 lg:col-span-1",
        suggestion != null && "deplo-brand-wash",
      )}
    >
      {hostCap && (
        <div className="flex items-center gap-2 text-sm">
          <Server className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">
            <LoadingText>{hostCap.name}</LoadingText>
          </span>
          <span className="shrink-0 text-muted-foreground">
            <LoadingText>
              {fmtMemMb(hostCap.memoryMb)} · {fmtCpu(hostCap.cpuCores)}
            </LoadingText>
          </span>
        </div>
      )}
      {suggestion ? (
        <div className="mt-auto flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-0.5">
            <p className="flex items-center gap-2 text-sm">
              <Sparkles className="size-4 shrink-0" />
              <span>
                {t.rich("suggested", {
                  size: t(`presets.${suggestion.key}`),
                  memory: fmtMemMb(suggestion.memoryMb),
                  cpu: fmtCpu(suggestion.cpuCores),
                  value: (chunks) => (
                    <span className="font-medium">{chunks}</span>
                  ),
                })}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">{t("peakHeadroom")}</p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => onApplySuggestion(suggestion)}
          >
            {t("apply")}
          </Button>
        </div>
      ) : (
        peak && (
          <p className="mt-auto text-xs text-muted-foreground">
            {t("fitsPeak")}
          </p>
        )
      )}
    </div>
  );
}
