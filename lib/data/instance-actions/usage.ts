import "server-only";

import { readTeamUsage, readWorkloadUsage } from "../quotas/resources";
import { requireInstanceBadge } from "./gate";
import type { InstanceRunners } from "./runners";

export const usageActions: InstanceRunners<"usage.read"> = {
  "usage.read": async ({ teamId, appId, month = "current" }) => {
    requireInstanceBadge("view_users");
    return {
      ...(await readTeamUsage(teamId, month)),
      ...(appId && { app: await readWorkloadUsage(teamId, appId, month) }),
    };
  },
};
