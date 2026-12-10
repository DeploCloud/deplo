"use client";

import * as React from "react";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FieldLabel } from "@/components/ui/info-tip";
import type { ScopeSelection } from "@/components/settings/tokens/scope-picker/selection";
import { scopeLabel } from "@/components/settings/tokens/scope-label";
import { presetIdFor } from "@/lib/token-presets";
import type { Capability } from "@/lib/types/identity";
import type { ScopeTreeTeam } from "@/lib/data/tokens/scope-tree";
import { useAgentLabel, type AgentDef } from "../agents";
import { StepShell } from "./step-shell";
import { Spinner } from "@/components/ui/spinner";

export function PermissionsStep({
  agent,
  tree,
  name,
  caps,
  scope,
  expiry,
  pending,
  canConnect,
  onName,
  onExpiry,
  onEdit,
  onCreate,
  onBack,
}: {
  agent: AgentDef;
  tree: ScopeTreeTeam[];
  name: string;
  caps: Capability[];
  scope: ScopeSelection;
  expiry: string;
  pending: boolean;
  canConnect: boolean;
  onName: (value: string) => void;
  onExpiry: (value: string) => void;
  onEdit: (which: "permissions" | "access") => void;
  onCreate: () => void;
  onBack: () => void;
}) {
  const t = useTranslations("mcp.permissions");
  const tt = useTranslations("tokens");
  const ts = useTranslations("tokens.scope");
  const tc = useTranslations("common");
  const presetId = presetIdFor(caps);
  return (
    <StepShell
      title={t("title", { agent: useAgentLabel()(agent) })}
      lead={t("lead")}
      action={
        <>
          <Button variant="outline" className="mr-auto" onClick={onBack}>
            {tc("back")}
          </Button>
          <Button
            onClick={onCreate}
            disabled={pending || !name.trim() || !canConnect}
          >
            {pending && <Spinner className="size-4" />}
            {tt("editor.create")}
          </Button>
        </>
      }
    >
      <div className="w-full space-y-4 text-left">
        <div className="grid gap-2">
          <FieldLabel
            htmlFor="mcp-token-name"
            info={t("nameInfo")}
            docs="mcp.connect"
          >
            {tt("editor.name")}
          </FieldLabel>
          <Input
            id="mcp-token-name"
            value={name}
            onChange={(e) => onName(e.target.value)}
            maxLength={40}
          />
        </div>

        <div className="divide-y divide-border rounded-lg border border-border backdrop-blur-lg">
          <SummaryRow
            label={tt("editor.permissions")}
            action={t("changePermissions")}
            onClick={() => onEdit("permissions")}
          >
            <span className="truncate text-sm">
              {presetId
                ? tt(`presets.${presetId}.name`)
                : t("selected", { count: caps.length })}
            </span>
          </SummaryRow>
          <SummaryRow
            label={tt("picker.access")}
            action={t("changeAccess")}
            onClick={() => onEdit("access")}
          >
            <span className="truncate text-sm">
              {
                scopeLabel(
                  ts,
                  {
                    scoped:
                      scope.teamIds.length +
                        scope.projectIds.length +
                        scope.folderIds.length +
                        scope.appIds.length >
                      0,
                    ...scope,
                  },
                  Object.fromEntries(tree.map((t) => [t.id, t.name])),
                ).text
              }
            </span>
          </SummaryRow>
          <div className="flex items-center gap-3 p-3">
            <span className="shrink-0 text-sm text-muted-foreground">
              {tt("editor.expires")}
            </span>
            <div className="ml-auto">
              <Select value={expiry} onValueChange={onExpiry}>
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="30">
                    {tt("editor.expiry.days30")}
                  </SelectItem>
                  <SelectItem value="90">
                    {tt("editor.expiry.days90")}
                  </SelectItem>
                  <SelectItem value="365">
                    {tt("editor.expiry.year")}
                  </SelectItem>
                  <SelectItem value="never">
                    {tt("editor.expiry.never")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      </div>
    </StepShell>
  );
}

function SummaryRow({
  label,
  action,
  children,
  onClick,
}: {
  label: string;
  action: string;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={action}
      className="flex w-full cursor-pointer items-center gap-3 p-3 text-left transition-colors hover:bg-accent"
    >
      <span className="shrink-0 text-sm text-muted-foreground">{label}</span>
      <span className="ml-auto flex min-w-0 items-center gap-2">
        {children}
      </span>
      <Pencil className="size-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
}
