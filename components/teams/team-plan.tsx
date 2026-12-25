"use client";

import * as React from "react";

const OutsidePlanContext = React.createContext<readonly string[]>([]);
const CanCreateTeamContext = React.createContext(true);

/** DEP-278: the permissions the active team's ceiling leaves out, for every picker to show as unavailable. */
export function TeamPlanProvider({
  outsidePlan,
  canCreateTeam,
  children,
}: {
  outsidePlan: string[];
  canCreateTeam: boolean;
  children: React.ReactNode;
}) {
  const key = outsidePlan.join(",");
  const value = React.useMemo(() => (key ? key.split(",") : []), [key]);
  return (
    <OutsidePlanContext.Provider value={value}>
      <CanCreateTeamContext.Provider value={canCreateTeam}>
        {children}
      </CanCreateTeamContext.Provider>
    </OutsidePlanContext.Provider>
  );
}

export function useOutsidePlan(): readonly string[] {
  return React.useContext(OutsidePlanContext);
}

/** On a hosting Deplo a customer's teams come from the provider, so no menu offers a new one. */
export function useCanCreateTeam(): boolean {
  return React.useContext(CanCreateTeamContext);
}
