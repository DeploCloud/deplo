import "server-only";

import { requireInstanceAdmin } from "../../membership";
import { securityState } from "../../security-updates/state";

export interface SecurityUpdatesStatus {
  lastCheckedAt: string | null;
  failingSince: string | null;
}

export async function securityUpdatesStatus(): Promise<SecurityUpdatesStatus> {
  await requireInstanceAdmin();
  const s = await securityState();
  return { lastCheckedAt: s.checkedAt, failingSince: s.failingSince };
}
