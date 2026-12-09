"use client";

import * as React from "react";
import { Cpu, Gauge, HardDrive, Layers, MemoryStick } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { type ResourceLimitsForm as FormState } from "@/lib/apps/resource-limits-model";
import { LimitGroup, LimitInput, LimitRow } from "./limit-fields";

const ADVANCED_KEYS: (keyof FormState)[] = [
  "memoryReservationMb",
  "swapMb",
  "cpuShares",
  "cpuset",
  "pidsLimit",
  "nofile",
  "nproc",
  "shmSizeMb",
  "storageGb",
  "oomScoreAdj",
];

function AdvancedRow({
  id,
  label,
  info,
  unit,
  min,
  type,
  placeholder,
  value,
  onChange,
  note,
}: {
  id: string;
  label: string;
  info: React.ReactNode;
  unit?: string;
  min?: number;
  type?: "number" | "text";
  placeholder?: string;
  value: string;
  onChange: (v: string) => void;
  note?: React.ReactNode;
}) {
  return (
    <LimitRow
      id={id}
      label={label}
      info={info}
      docs="resources.advanced"
      note={note}
    >
      <LimitInput
        id={id}
        unit={unit}
        min={min}
        type={type}
        placeholder={placeholder}
        value={value}
        onChange={onChange}
      />
    </LimitRow>
  );
}

export function AdvancedLimits({
  form,
  set,
  canProtectFromOom,
}: {
  form: FormState;
  set: (k: keyof FormState) => (v: string) => void;
  canProtectFromOom: boolean;
}) {
  const t = useTranslations("appSettings.resources.advanced");
  const ta = useTranslations("appSettings");
  const hasAdvanced = ADVANCED_KEYS.some((k) => form[k] !== "");
  const oomNegative = Number(form.oomScoreAdj) < 0;

  return (
    <Accordion
      type="single"
      collapsible
      defaultValue={hasAdvanced ? "advanced" : undefined}
      className="border-t border-border"
    >
      <AccordionItem value="advanced" className="border-none">
        <AccordionTrigger className="text-sm hover:no-underline">
          {t("title")}
        </AccordionTrigger>
        <AccordionContent className="pt-1">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <LimitGroup icon={MemoryStick} title={t("memory")}>
              <AdvancedRow
                id="limit-mem-reservation"
                label={t("memoryReservation")}
                info={t("memoryReservationInfo")}
                unit="MB"
                min={6}
                placeholder={ta("example", { value: "256" })}
                value={form.memoryReservationMb}
                onChange={set("memoryReservationMb")}
              />
              <AdvancedRow
                id="limit-swap"
                label={t("swap")}
                info={t("swapInfo")}
                unit="MB"
                min={6}
                placeholder={ta("example", { value: "1024" })}
                value={form.swapMb}
                onChange={set("swapMb")}
              />
            </LimitGroup>

            <LimitGroup icon={Cpu} title={t("cpu")}>
              <AdvancedRow
                id="limit-cpu-shares"
                label={t("cpuShares")}
                info={t("cpuSharesInfo")}
                unit={t("weight")}
                min={2}
                placeholder="1024"
                value={form.cpuShares}
                onChange={set("cpuShares")}
              />
              <AdvancedRow
                id="limit-cpuset"
                label={t("cpuset")}
                info={t("cpusetInfo")}
                type="text"
                placeholder={ta("example", { value: "0,2-3" })}
                value={form.cpuset}
                onChange={set("cpuset")}
              />
            </LimitGroup>

            <LimitGroup icon={Layers} title={t("processes")}>
              <AdvancedRow
                id="limit-pids"
                label={t("pids")}
                info={t("pidsInfo")}
                unit={t("count")}
                min={1}
                placeholder={ta("example", { value: "512" })}
                value={form.pidsLimit}
                onChange={set("pidsLimit")}
              />
              <AdvancedRow
                id="limit-nofile"
                label={t("nofile")}
                info={t("nofileInfo")}
                unit={t("count")}
                min={1}
                placeholder={ta("example", { value: "1024" })}
                value={form.nofile}
                onChange={set("nofile")}
              />
              <AdvancedRow
                id="limit-nproc"
                label={t("nproc")}
                info={t("nprocInfo")}
                unit={t("count")}
                min={1}
                placeholder={ta("example", { value: "512" })}
                value={form.nproc}
                onChange={set("nproc")}
              />
            </LimitGroup>

            <LimitGroup icon={HardDrive} title={t("storage")}>
              <AdvancedRow
                id="limit-shm"
                label={t("shm")}
                info={t("shmInfo")}
                unit="MB"
                min={1}
                placeholder={ta("example", { value: "64" })}
                value={form.shmSizeMb}
                onChange={set("shmSizeMb")}
              />
              <AdvancedRow
                id="limit-storage"
                label={t("disk")}
                info={t("diskInfo")}
                unit="GB"
                min={1}
                placeholder={ta("example", { value: "10" })}
                value={form.storageGb}
                onChange={set("storageGb")}
              />
            </LimitGroup>

            <LimitGroup icon={Gauge} title={t("pressure")}>
              <AdvancedRow
                id="limit-oom"
                label={t("oom")}
                info={canProtectFromOom ? t("oomInfoProtect") : t("oomInfo")}
                note={
                  oomNegative &&
                  !canProtectFromOom && (
                    <p className="mt-1.5 text-xs text-destructive">
                      {t("oomNegative")}
                    </p>
                  )
                }
                unit={t("score")}
                min={canProtectFromOom ? -1000 : 0}
                placeholder="0"
                value={form.oomScoreAdj}
                onChange={set("oomScoreAdj")}
              />
            </LimitGroup>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
