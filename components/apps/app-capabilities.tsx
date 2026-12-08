"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CAPABILITY_META } from "@/lib/capabilities";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Capability } from "@/lib/types/identity";

const AppCapabilitiesContext = React.createContext<ReadonlySet<Capability>>(
  new Set<Capability>(),
);

export function AppCapabilitiesProvider({
  capabilities,
  children,
}: {
  capabilities: Capability[];
  children: React.ReactNode;
}) {
  const key = capabilities.join(",");
  const value = React.useMemo(
    () => new Set<Capability>(key ? (key.split(",") as Capability[]) : []),
    [key],
  );
  return (
    <AppCapabilitiesContext.Provider value={value}>
      {children}
    </AppCapabilitiesContext.Provider>
  );
}

export function useAppCan(cap: Capability): boolean {
  return React.useContext(AppCapabilitiesContext).has(cap);
}

export function needsCapability(cap: Capability): string {
  return `Needs the “${CAPABILITY_META[cap].label}” permission`;
}

export function useNeedsCapability(): (cap: Capability) => string {
  const t = useTranslations("app.capability");
  return (cap) => t("needs", { permission: CAPABILITY_META[cap].label });
}

export function CapabilityFieldset({
  cap,
  children,
}: {
  cap: Capability;
  children: React.ReactNode;
}) {
  const can = useAppCan(cap);
  const t = useTranslations("app.capability");
  if (can) return <>{children}</>;
  return (
    <>
      <p className="rounded-xl border border-border bg-surface px-3 py-2 text-sm text-muted-foreground">
        {t("readOnly", { permission: CAPABILITY_META[cap].label })}
      </p>
      <fieldset disabled className="contents">
        {children}
      </fieldset>
    </>
  );
}

export function CapabilityTip({
  cap,
  children,
  className,
}: {
  cap: Capability;
  children: React.ReactNode;
  className?: string;
}) {
  const can = useAppCan(cap);
  const needs = useNeedsCapability();
  if (can) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("inline-flex cursor-not-allowed", className)}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>{needs(cap)}</TooltipContent>
    </Tooltip>
  );
}
