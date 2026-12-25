"use client";

import * as React from "react";

/** Loads the tabs' skeletons once the page is idle, so a tab opened from outside its App draws one at once. */
export function WarmTabs() {
  React.useEffect(() => {
    const warm = async () => {
      const [apps, databases] = await Promise.all([
        import("@/components/apps/app-tab-skeletons"),
        import("@/components/storage/database-tab-skeleton"),
      ]);
      await apps.appTabs.loadAll();
      await databases.databaseTabs.loadAll();
    };
    // Safari has no requestIdleCallback.
    const timer = setTimeout(() => {
      const run = () => void warm().catch(() => {});
      if ("requestIdleCallback" in window) requestIdleCallback(run);
      else run();
    }, 2000);
    return () => clearTimeout(timer);
  }, []);
  return null;
}
