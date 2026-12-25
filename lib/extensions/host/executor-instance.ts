import "server-only";

import type { InstanceAction } from "@deplocloud/sdk/manifest";

import { V1Error } from "./v1";

export interface InstanceContext {
  // What the action's Activity row and author columns name.
  actor: string;
  // Who clicked, null with nobody on the request.
  userId: string | null;
  slug: string;
}

/** Runs one instance action inside `execute`, on input its schema passed: lib/data/instance-actions checks the badge. */
export const runInstance: (
  action: InstanceAction,
  input: unknown,
  ctx: InstanceContext,
) => Promise<unknown> = async (action) => {
  throw new V1Error("UNAVAILABLE", `${action} is not supported yet.`);
};
