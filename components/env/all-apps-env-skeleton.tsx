"use client";

import type { AppEnvGroup } from "@/lib/data/env";
import type { AppliedSharedVarDTO } from "@/lib/data/shared-vars/app-view";
import type { TeamEnvironment } from "@/lib/data/environments";
import { daysAgo, AllAppsEnvManager } from "./all-apps-env-manager";

const PLACEHOLDER_AUTHOR = {
  id: "loading-author",
  name: "Someone",
  username: "lisadev",
  avatarColor: "",
  avatarUrl: null,
};

function placeholderGroup(
  id: string,
  projectId: string | null,
  updatedAt: string,
  keys: string[],
): AppEnvGroup {
  return {
    app: {
      id,
      name: "app-name",
      slug: id,
      projectId,
      environmentId: projectId ? "loading-env" : null,
      logo: null,
      primaryDomain: "app-name-quiet-falcon-0000.example.io",
    },
    vars: keys.map((key, i) => ({
      id: `${id}-${i}`,
      key,
      value: "",
      masked: true,
      targets: [],
      type: i % 2 ? "secret" : "plain",
      note: null,
      connected: false,
      database: null,
      detectedDatabase: null,
      createdBy: PLACEHOLDER_AUTHOR,
      updatedBy: PLACEHOLDER_AUTHOR,
      createdAt: updatedAt,
      updatedAt,
    })),
  };
}

// Mixed types and one shared link, so the filter bar offers what a real team's does.
const PLACEHOLDER_GROUPS = [
  placeholderGroup("loading-a", "loading-project", daysAgo(60), [
    "GENERIC_TIMEZONE",
    "SERVICE_HOST",
    "SERVICE_PORT",
  ]),
  placeholderGroup("loading-b", "loading-project", daysAgo(61), [
    "SENTRY_DSN",
    "APP_SECRET",
    "DATABASE_TYPE",
    "DATABASE_URL",
  ]),
  placeholderGroup("loading-c", null, daysAgo(62), [
    "SESSION_LIFETIME",
    "BASE_URL",
    "TIMEZONE",
  ]),
];
const PLACEHOLDER_SHARED: Record<string, AppliedSharedVarDTO[]> = {
  "loading-b": [
    {
      appId: "loading-b",
      id: "loading-shared",
      key: "SENTRY_DSN",
      value: "",
      masked: false,
      note: null,
      targets: [],
      updatedBy: PLACEHOLDER_AUTHOR,
      updatedAt: daysAgo(60.9),
    },
  ],
};
const PLACEHOLDER_ENVIRONMENTS: TeamEnvironment[] = [
  {
    id: "loading-env",
    name: "Production",
    slug: "production",
    kind: "production",
    projectId: "loading-project",
    projectName: "Project",
    projectColor: null,
  },
];
const PLACEHOLDER_PROJECTS = [
  {
    id: "loading-project",
    name: "Project",
    slug: "project",
    color: null,
    appCount: 2,
    environmentCount: 1,
  },
];

/** The All tab while it loads: the real filters and cards over placeholder rows. */
export function AllAppsEnvSkeleton() {
  return (
    <AllAppsEnvManager
      loading
      groups={PLACEHOLDER_GROUPS}
      sharedByApp={PLACEHOLDER_SHARED}
      sharedVars={[]}
      canCreateShared={false}
      apps={PLACEHOLDER_GROUPS.map((g) => g.app)}
      projects={PLACEHOLDER_PROJECTS}
      environments={PLACEHOLDER_ENVIRONMENTS}
    />
  );
}
