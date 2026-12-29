"use client";

import * as React from "react";

import { whenIdle } from "@/components/shared/on-demand";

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
    return whenIdle(() => void warm().catch(() => {}), 2000);
  }, []);
  return null;
}
