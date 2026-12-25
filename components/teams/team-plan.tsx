"use client";

import * as React from "react";

const OutsidePlanContext = React.createContext<readonly string[]>([]);
const CanCreateTeamContext = React.createContext(true);
const ServerChoiceContext = React.createContext(true);
const HostingContext = React.createContext(false);

/** DEP-278: the permissions the active team's ceiling leaves out, for every picker to show as unavailable. */
export function TeamPlanProvider({
  outsidePlan,
  canCreateTeam,
  serverChoice,
  hosting = false,
  children,
}: {
  outsidePlan: string[];
  canCreateTeam: boolean;
  serverChoice: boolean;
  hosting?: boolean;
  children: React.ReactNode;
}) {
  const key = outsidePlan.join(",");
  const value = React.useMemo(() => (key ? key.split(",") : []), [key]);
  return (
    <OutsidePlanContext.Provider value={value}>
      <CanCreateTeamContext.Provider value={canCreateTeam}>
        <ServerChoiceContext.Provider value={serverChoice}>
          <HostingContext.Provider value={hosting}>
            {children}
          </HostingContext.Provider>
        </ServerChoiceContext.Provider>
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

/** False when Deplo picks the active team's servers (design §6.2), so no screen offers one it would refuse. */
export function useServerChoice(): boolean {
  return React.useContext(ServerChoiceContext);
}

/** A hosting Deplo, where an account goes with its last team. */
export function useHosting(): boolean {
  return React.useContext(HostingContext);
}
