"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FieldLabel } from "@/components/ui/info-tip";
import { DocsLink } from "@/components/ui/docs-link";
import { PermissionPicker } from "@/components/settings/permission-picker";
import { ScopePicker } from "@/components/settings/tokens/scope-picker/picker";
import type { ScopeSelection } from "@/components/settings/tokens/scope-picker/selection";
import { presetIdFor, TOKEN_PRESETS } from "@/lib/token-presets";
import type { Capability } from "@/lib/types/identity";
import type { ScopeTreeTeam } from "@/lib/data/tokens/scope-tree";
import { useAgentLabel, type AgentDef } from "../agents";

const CUSTOM = "custom";

export function PermissionsDialog({
  open,
  onOpenChange,
  agent,
  caps,
  onCaps,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: AgentDef | null;
  caps: Capability[];
  onCaps: (caps: Capability[]) => void;
}) {
  const t = useTranslations("mcp.dialogs");
  const tt = useTranslations("tokens");
  const tc = useTranslations("common");
  const label = useAgentLabel();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {agent
              ? t("permissionsTitle", { agent: label(agent) })
              : t("permissionsTitleAny")}
          </DialogTitle>
          <DialogDescription className="mt-1">
            {t("permissionsLead")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            onOpenChange(false);
          }}
        >
          <div className="grid gap-3">
            <div className="grid gap-2">
              <FieldLabel
                htmlFor="mcp-preset"
                info={t("templateInfo")}
                docs="tokens.capabilities"
              >
                {tt("editor.template")}
              </FieldLabel>
              <Select
                value={presetIdFor(caps) ?? CUSTOM}
                onValueChange={(id) => {
                  const next = TOKEN_PRESETS.find((p) => p.id === id);
                  if (next) onCaps(next.capabilities);
                }}
              >
                <SelectTrigger id="mcp-preset" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TOKEN_PRESETS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {tt(`presets.${p.id}.name`)}
                    </SelectItem>
                  ))}
                  {presetIdFor(caps) ? null : (
                    <SelectItem value={CUSTOM} disabled>
                      {tt("editor.custom")}
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <PermissionPicker
              collapsible
              capabilities={caps}
              onChange={onCaps}
              scroll
              hint={t("permissionsHint")}
            />
          </div>
          <DialogFooter>
            <Button type="submit">{tc("done")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AccessDialog({
  open,
  onOpenChange,
  agent,
  tree,
  scope,
  onScope,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: AgentDef | null;
  tree: ScopeTreeTeam[];
  scope: ScopeSelection;
  onScope: (scope: ScopeSelection) => void;
}) {
  const t = useTranslations("mcp.dialogs");
  const tc = useTranslations("common");
  const label = useAgentLabel();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {agent
              ? t("accessTitle", { agent: label(agent) })
              : t("accessTitleAny")}
          </DialogTitle>
          <DialogDescription className="mt-1">
            {t.rich("accessBody", { strong: (c) => <strong>{c}</strong> })}{" "}
            <DocsLink topic="tokens.scope" />
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            onOpenChange(false);
          }}
        >
          <ScopePicker
            tree={tree}
            selection={scope}
            onChange={onScope}
            info={t("accessInfo")}
            docs="tokens.scope"
          />
          <DialogFooter>
            <Button type="submit">{tc("done")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
