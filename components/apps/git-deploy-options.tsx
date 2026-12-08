"use client";

import * as React from "react";
import { GitBranch, Tag } from "lucide-react";
import { useTranslations } from "next-intl";
import { FieldLabel } from "@/components/ui/info-tip";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { GitTriggerType } from "@/lib/types/build";

export interface GitDeployOptionsValue {
  triggerType: GitTriggerType;
  watchPaths: string;
  submodules: boolean;
}

export function watchPathsToArray(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const DEFAULT_GIT_DEPLOY_OPTIONS: GitDeployOptionsValue = {
  triggerType: "push",
  watchPaths: "",
  submodules: false,
};

export function GitDeployOptions({
  value,
  onChange,
  disabled,
}: {
  value: GitDeployOptionsValue;
  onChange: (next: GitDeployOptionsValue) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("newApp.gitOptions");
  const set = (patch: Partial<GitDeployOptionsValue>) =>
    onChange({ ...value, ...patch });

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <FieldLabel info={t("triggerInfo")} docs="releases.trigger">
          {t("trigger")}
        </FieldLabel>
        <Select
          value={value.triggerType}
          onValueChange={(v) => set({ triggerType: v as GitTriggerType })}
          disabled={disabled}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="push">
              <span className="flex items-center gap-2">
                <GitBranch className="size-4 text-muted-foreground" />
                {t("onPush")}
              </span>
            </SelectItem>
            <SelectItem value="tag">
              <span className="flex items-center gap-2">
                <Tag className="size-4 text-muted-foreground" />
                {t("onTag")}
              </span>
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <FieldLabel
          info={t.rich("submodulesInfo", {
            code: (c) => <code className="font-mono">{c}</code>,
          })}
          docs="releases.submodules"
          infoLabel={t("submodulesInfoLabel")}
        >
          {t("submodules")}
        </FieldLabel>
        <div className="flex items-center justify-between rounded-xl border border-border p-3">
          <p className="text-xs text-muted-foreground">{t("submodulesHint")}</p>
          <Switch
            checked={value.submodules}
            onCheckedChange={(v) => set({ submodules: v })}
            disabled={disabled}
          />
        </div>
      </div>

      <div className="space-y-2 sm:col-span-2">
        <FieldLabel info={t("watchPathsInfo")} docs="releases.watchPaths">
          {t("watchPaths")}{" "}
          <span className="font-normal text-muted-foreground">
            {t("optional")}
          </span>
        </FieldLabel>
        <Textarea
          value={value.watchPaths}
          onChange={(e) => set({ watchPaths: e.target.value })}
          placeholder={"apps/web/**\npackages/ui/**"}
          rows={3}
          disabled={disabled}
        />
      </div>
    </div>
  );
}
