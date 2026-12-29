"use client";

import * as React from "react";
import { useLiveRunning } from "./app-live-status";
import { type AppNavState, setAppNav } from "./app-nav-store";

export function AppNavSync({ nav }: { nav: AppNavState }) {
  const running = useLiveRunning(nav.running);
  // By its text: the page sends an equal object again at every refresh.
  const state = JSON.stringify({ ...nav, running });

  React.useEffect(() => setAppNav(JSON.parse(state) as AppNavState), [state]);

  React.useEffect(() => {
    return () => setAppNav(null);
  }, []);

  return null;
}
