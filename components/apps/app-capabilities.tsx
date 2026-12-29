"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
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
const AppReadOnlyContext = React.createContext(false);

export function AppCapabilitiesProvider({
  capabilities,
  readOnly = false,
  children,
}: {
  capabilities: Capability[];
  readOnly?: boolean;
  children: React.ReactNode;
}) {
  const key = capabilities.join(",");
  const value = React.useMemo(
    () => new Set<Capability>(key ? (key.split(",") as Capability[]) : []),
    [key],
  );
  return (
    <AppCapabilitiesContext.Provider value={value}>
      <AppReadOnlyContext.Provider value={readOnly}>
        {children}
      </AppReadOnlyContext.Provider>
    </AppCapabilitiesContext.Provider>
  );
}

export function useAppCan(cap: Capability): boolean {
  return React.useContext(AppCapabilitiesContext).has(cap);
}

/** DEP-279: the App or its team is suspended, so its actions are hidden rather than disabled. */
export function useAppReadOnly(): boolean {
  return React.useContext(AppReadOnlyContext);
}

export function useNeedsCapability(): (cap: Capability) => string {
  const t = useTranslations("app.capability");
  const tp = useTranslations("permissions.caps");
  return (cap) => t("needs", { permission: tp(`${cap}.label`) });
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
  const tp = useTranslations("permissions.caps");
  if (can) return <>{children}</>;
  return (
    <>
      <p className="rounded-xl border border-border bg-surface px-3 py-2 text-sm text-muted-foreground">
        {t("readOnly", { permission: tp(`${cap}.label`) })}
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
