"use client";

import * as React from "react";

const OutsidePlanContext = React.createContext<readonly string[]>([]);

/** DEP-278: the permissions the active team's ceiling leaves out, for every picker to show as unavailable. */
export function TeamPlanProvider({
  outsidePlan,
  children,
}: {
  outsidePlan: string[];
  children: React.ReactNode;
}) {
  const key = outsidePlan.join(",");
  const value = React.useMemo(() => (key ? key.split(",") : []), [key]);
  return (
    <OutsidePlanContext.Provider value={value}>
      {children}
    </OutsidePlanContext.Provider>
  );
}

export function useOutsidePlan(): readonly string[] {
  return React.useContext(OutsidePlanContext);
}
