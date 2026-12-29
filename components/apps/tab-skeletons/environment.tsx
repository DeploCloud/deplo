"use client";

import { EnvManager } from "@/components/env/env-manager";

export function EnvironmentSkeleton() {
  return (
    <div aria-busy className="space-y-6">
      <EnvManager
        loading
        appId=""
        vars={[]}
        sharedVars={[]}
        sharedVarDetails={[]}
        canCreateShared={false}
        apps={[]}
        projects={[]}
        environments={[]}
      />
    </div>
  );
}
