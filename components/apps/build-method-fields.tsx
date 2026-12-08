"use client";

import * as React from "react";
import { Boxes, FileCode2, RotateCcw, Wand2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import type { DocsTopic } from "@/lib/docs";
import { Checkbox } from "@/components/ui/checkbox";
import {
  SegmentedTabsList,
  SegmentedTabsTrigger,
  Tabs,
} from "@/components/ui/tabs";
import { Combobox } from "@/components/shared/combobox";
import { FrameworkIcon } from "@/components/shared/framework-icons";
import {
  FRAMEWORKS,
  frameworkById,
  supportsFrameworkDetection,
  type FrameworkId,
} from "@/lib/apps/framework-catalog";
import {
  BUILD_METHOD_NAMES,
  buildsWithRailpack,
  type BuildMethodChoice,
} from "@/lib/apps/build-method";
import { cn } from "@/lib/utils";
import type { BuildMethod, BuildMethodSettings } from "@/lib/types/build";

// Railpack has no tab of its own: it is Automatic with the file check off (RailpackOptions).
const METHOD_TABS = [
  { id: "auto", icon: Wand2 },
  { id: "dockerfile", icon: FileCode2 },
  { id: "compose", icon: Boxes },
] as const;

export function BuildMethodFields({
  method,
  settings,
  onMethodChange,
  onSettingsChange,
  lastBuiltWith,
  framework,
  detectedFramework,
  onFrameworkChange,
  children,
}: {
  method: BuildMethodChoice;
  settings: BuildMethodSettings;
  onMethodChange: (m: BuildMethodChoice) => void;
  onSettingsChange: (patch: Partial<BuildMethodSettings>) => void;
  lastBuiltWith?: BuildMethod | null;
  framework?: string | null;
  detectedFramework?: string | null;
  onFrameworkChange?: (id: string | null) => void;
  children?: React.ReactNode;
}) {
  const t = useTranslations("newApp.buildMethod");
  const showFramework =
    onFrameworkChange != null && supportsFrameworkDetection(method);
  const hasFields =
    showFramework ||
    !buildsWithRailpack(method) ||
    React.Children.toArray(children).length > 0;

  const fields = (
    <>
      {showFramework && onFrameworkChange && (
        <FrameworkField
          framework={framework ?? null}
          detected={detectedFramework ?? null}
          onChange={onFrameworkChange}
        />
      )}

      {method === "dockerfile" && (
        <>
          <TextField
            label={t("dockerfilePath")}
            placeholder={t("dockerfilePathPlaceholder")}
            value={settings.dockerfilePath ?? ""}
            onChange={(v) => onSettingsChange({ dockerfilePath: v })}
            help={t("dockerfilePathHelp")}
          />
          <TextField
            label={t("buildContext")}
            placeholder="."
            value={settings.dockerContextPath ?? ""}
            onChange={(v) => onSettingsChange({ dockerContextPath: v })}
            help={t("buildContextHelp")}
          />
          <TextField
            label={t("buildStage")}
            placeholder={t("buildStagePlaceholder")}
            value={settings.dockerBuildStage ?? ""}
            onChange={(v) => onSettingsChange({ dockerBuildStage: v })}
            help={t("buildStageHelp")}
          />
        </>
      )}

      {method === "compose" && (
        <TextField
          label={t("composeFile")}
          placeholder={t("composeFilePlaceholder")}
          value={settings.composeFile ?? ""}
          onChange={(v) => onSettingsChange({ composeFile: v })}
          help={t("composeFileHelp")}
          className="sm:col-span-2"
        />
      )}

      {children}
    </>
  );

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Tabs
          value={method === "railpack" ? "auto" : method}
          onValueChange={(v) => onMethodChange(v as BuildMethodChoice)}
        >
          <SegmentedTabsList aria-label={t("label")}>
            {METHOD_TABS.map(({ id, icon: Icon }) => (
              <SegmentedTabsTrigger
                key={id}
                value={id}
                className="max-sm:[&_svg]:hidden"
              >
                <Icon />
                {t(`tabs.${id}`)}
              </SegmentedTabsTrigger>
            ))}
          </SegmentedTabsList>
        </Tabs>
        <p className="text-xs text-muted-foreground">
          {t(`lines.${method}`)}
          {method === "auto" && lastBuiltWith && (
            <>
              {" "}
              {t.rich("lastDeploy", {
                method: BUILD_METHOD_NAMES[lastBuiltWith],
                name: (c) => <span className="text-foreground">{c}</span>,
              })}
            </>
          )}
        </p>
      </div>

      {hasFields && <div className="grid gap-4 sm:grid-cols-2">{fields}</div>}
    </div>
  );
}

export function RailpackOptions({
  method,
  settings,
  onMethodChange,
  onSettingsChange,
}: {
  method: BuildMethodChoice;
  settings: BuildMethodSettings;
  onMethodChange: (m: BuildMethodChoice) => void;
  onSettingsChange: (patch: Partial<BuildMethodSettings>) => void;
}) {
  const t = useTranslations("newApp.buildMethod");
  if (!buildsWithRailpack(method)) return null;
  return (
    <div className="space-y-3">
      <CheckField
        id="single-page-app"
        checked={settings.staticSinglePageApp ?? false}
        onChange={(v) => onSettingsChange({ staticSinglePageApp: v })}
        info={t("spaInfo")}
      >
        {t("spa")}
      </CheckField>
      <CheckField
        id="always-railpack"
        checked={method === "railpack"}
        onChange={(v) => onMethodChange(v ? "railpack" : "auto")}
        info={t("alwaysRailpackInfo")}
        docs="build.methods"
      >
        {t("alwaysRailpack")}
      </CheckField>
    </div>
  );
}

function CheckField({
  id,
  checked,
  onChange,
  info,
  docs,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  info: string;
  docs?: DocsTopic;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
      />
      <FieldLabel htmlFor={id} info={info} docs={docs}>
        {children}
      </FieldLabel>
    </div>
  );
}

const AUTO = "__auto";

const SORTED_FRAMEWORKS = [...FRAMEWORKS].sort((a, b) =>
  a.name.localeCompare(b.name),
);

const frameworkMark = (id: string) =>
  id === AUTO ? (
    <Wand2 className="size-4 text-muted-foreground" />
  ) : (
    <FrameworkIcon id={id as FrameworkId} className="size-4" />
  );

function FrameworkField({
  framework,
  detected,
  onChange,
}: {
  framework: string | null;
  detected: string | null;
  onChange: (id: string | null) => void;
}) {
  const t = useTranslations("newApp.buildMethod");
  const tn = useTranslations("newApp");
  const choices = React.useMemo(
    () => [{ id: AUTO, name: t("detectAutomatically") }, ...SORTED_FRAMEWORKS],
    [t],
  );
  const detectedDef = frameworkById(detected);
  const overridden = framework != null && framework !== detected;

  return (
    <div className="space-y-2">
      <FieldLabel
        htmlFor="framework"
        info={t("frameworkInfo")}
        docs="build.methods"
      >
        {t("framework")}
      </FieldLabel>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Combobox
            id="framework"
            items={choices}
            value={framework ?? AUTO}
            onChange={(id) => onChange(id === AUTO ? null : id)}
            getKey={(f) => f.id}
            matches={(f, q) => f.name.toLowerCase().includes(q)}
            displayValue={(f) => f.name}
            renderLeading={(f) => frameworkMark(f.id)}
            renderOption={(f) => (
              <span className="flex items-center gap-2 text-sm">
                {frameworkMark(f.id)}
                {f.name}
              </span>
            )}
            placeholder={t("detectAutomatically")}
            searchPlaceholder={t("searchFrameworks")}
            emptyLabel={() => t("noFramework")}
          />
        </div>
        {overridden && (
          <Button
            type="button"
            variant="ghost"
            className="shrink-0"
            onClick={() => onChange(null)}
          >
            <RotateCcw className="size-3.5" />
            {detectedDef
              ? t("useFramework", { name: detectedDef.name })
              : tn("reset")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  help,
  docs,
  disabled,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  help?: string;
  docs?: DocsTopic;
  disabled?: boolean;
  className?: string;
}) {
  const id = React.useId();
  return (
    <div className={cn("space-y-2", className)}>
      <FieldLabel htmlFor={id} info={help} docs={docs}>
        {label}
      </FieldLabel>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="font-mono text-xs"
      />
    </div>
  );
}
