"use client";

import { AppActivityHeader } from "@/components/apps/app-tab-headers";
import { ScopedActivitySkeleton } from "@/components/activity/scoped-activity-skeleton";

export function ActivitySkeleton() {
  return (
    <div aria-busy className="space-y-5">
      <AppActivityHeader />
      <ScopedActivitySkeleton />
    </div>
  );
}
