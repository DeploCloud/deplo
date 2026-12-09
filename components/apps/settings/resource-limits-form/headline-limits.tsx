"use client";

import { useTranslations } from "next-intl";
import { Bone } from "@/components/ui/skeleton";
import {
  LoadingText,
  useSettingsLoading,
} from "@/components/apps/settings/settings-loading";
import {
  type ResourceLimitsForm as FormState,
  type ResourceSize,
  suggestedSize,
  fmtMemMb,
  fmtCpu,
} from "@/lib/apps/resource-limits-model";
import { cn } from "@/lib/utils";
import type { createTranslator } from "next-intl";
import type { Messages } from "@/lib/i18n/catalog";
import { LimitCell, LimitInput } from "./limit-fields";
import { HostSummaryCell, type HostInfo } from "./host-capacity";
import { Meter } from "./usage-meter";
import type { LiveUsage } from "./use-live-usage";
import { useFormats } from "@/lib/i18n/format";

const MIB = 1048576;

type ResourceWords = ReturnType<
  typeof createTranslator<Messages, "appSettings.resources">
>;

const capLine = (t: ResourceWords, cap: string | null, full: string | null) =>
  cap && full
    ? t("capOf", { cap, full })
    : cap
      ? cap
      : full
        ? t("noLimitOf", { full })
        : t("noLimit");

const usageLine = (
  t: ResourceWords,
  usage: LiveUsage,
  used: string,
  peakStr: string,
) =>
  usage.samples.length === 0
    ? null
    : usage.current
      ? t("using", { used, peak: peakStr })
      : usage.peak
        ? t("notRunningPeak", { peak: peakStr })
        : t("notRunning");

function CapCaptions({
  usage,
  cap,
  full,
  used,
  peakText,
}: {
  usage: LiveUsage;
  cap: string | null;
  full: string | null;
  used: string;
  peakText: string;
}) {
  const t = useTranslations("appSettings.resources");
  const loading = useSettingsLoading();
  // The usage line keeps its row while empty, so the first sample never pushes the card.
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground">
      <p>
        <LoadingText>{capLine(t, cap, full)}</LoadingText>
      </p>
      <p className="min-h-lh">
        {loading ? (
          <Bone>{t("usingSkeleton")}</Bone>
        ) : (
          usageLine(t, usage, used, peakText)
        )}
      </p>
    </div>
  );
}

export function HeadlineLimits({
  form,
  set,
  hostCap,
  usage,
  noun,
  onApplySuggestion,
}: {
  form: FormState;
  set: (k: keyof FormState) => (v: string) => void;
  hostCap: HostInfo | null;
  usage: LiveUsage;
  noun: string;
  onApplySuggestion: (size: ResourceSize) => void;
}) {
  const t = useTranslations("appSettings.resources");
  const f = useFormats();
  const { peak, last, current } = usage;
  const memCap = Number(form.memoryMb) > 0 ? Number(form.memoryMb) : null;
  const cpuCap = Number(form.cpuCores) > 0 ? Number(form.cpuCores) : null;
  const suggestion = peak ? suggestedSize(peak, hostCap) : null;
  const suggestionIsCurrent =
    suggestion != null &&
    memCap === suggestion.memoryMb &&
    cpuCap === suggestion.cpuCores;
  const memBelowPeak = memCap != null && peak != null && memCap < peak.memoryMb;
  const cpuBelowPeak = cpuCap != null && peak != null && cpuCap < peak.cpuCores;
  const showSuggestion = suggestion != null && !suggestionIsCurrent;
  const sideCell = hostCap != null || showSuggestion;

  return (
    <div
      className={cn("grid gap-3 sm:grid-cols-2", sideCell && "lg:grid-cols-3")}
    >
      <LimitCell
        id="limit-memory"
        label={t("memory")}
        info={t("memoryInfo")}
        docs="resources.core"
        input={
          <LimitInput
            id="limit-memory"
            unit="MB"
            min={6}
            placeholder={t("noLimit")}
            value={form.memoryMb}
            onChange={set("memoryMb")}
          />
        }
      >
        {hostCap && hostCap.memoryMb > 0 && (
          <Meter
            cap={memCap}
            used={current ? current.memUsed / MIB : null}
            full={hostCap.memoryMb}
            step={128}
            label={t("memory")}
            valueText={memCap != null ? fmtMemMb(memCap) : t("noLimit")}
            onChange={(v) => set("memoryMb")(v ? String(v) : "")}
          />
        )}
        <CapCaptions
          usage={usage}
          cap={memCap != null ? fmtMemMb(memCap) : null}
          full={
            hostCap && hostCap.memoryMb > 0 ? fmtMemMb(hostCap.memoryMb) : null
          }
          used={f.bytes(last?.memUsed ?? 0)}
          peakText={f.bytes((peak?.memoryMb ?? 0) * MIB)}
        />
        {memBelowPeak && (
          <p className="text-xs text-warning">{t("memoryBelowPeak")}</p>
        )}
      </LimitCell>

      <LimitCell
        id="limit-cpu"
        label={t("cpu")}
        info={t("cpuInfo")}
        docs="resources.core"
        input={
          <LimitInput
            id="limit-cpu"
            unit={t("cores")}
            min={0}
            step={0.1}
            placeholder={t("noLimit")}
            value={form.cpuCores}
            onChange={set("cpuCores")}
          />
        }
      >
        {hostCap && hostCap.cpuCores > 0 && (
          <Meter
            cap={cpuCap}
            used={current ? current.cpu / 100 : null}
            full={hostCap.cpuCores}
            step={0.25}
            label={t("cpu")}
            valueText={cpuCap != null ? fmtCpu(cpuCap) : t("noLimit")}
            onChange={(v) => set("cpuCores")(v ? String(v) : "")}
          />
        )}
        <CapCaptions
          usage={usage}
          cap={cpuCap != null ? fmtCpu(cpuCap) : null}
          full={
            hostCap && hostCap.cpuCores > 0 ? fmtCpu(hostCap.cpuCores) : null
          }
          used={fmtCpu((last?.cpu ?? 0) / 100)}
          peakText={fmtCpu(peak?.cpuCores ?? 0)}
        />
        {cpuBelowPeak && (
          <p className="text-xs text-warning">{t("cpuBelowPeak", { noun })}</p>
        )}
      </LimitCell>

      {sideCell && (
        <HostSummaryCell
          hostCap={hostCap}
          suggestion={showSuggestion ? suggestion : null}
          peak={peak}
          onApplySuggestion={onApplySuggestion}
        />
      )}
    </div>
  );
}
