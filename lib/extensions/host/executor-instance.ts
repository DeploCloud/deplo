import "server-only";

import type { InstanceAction, InstanceInput } from "@deplocloud/sdk/manifest";

import {
  approveDestination,
  listDestinations,
  removeDestination,
} from "../../data/extension-destinations";
import { appActions } from "../../data/instance-actions/apps";
import { networkActions } from "../../data/instance-actions/network";
import { platformActions } from "../../data/instance-actions/platform";
import type { InstanceRunners } from "../../data/instance-actions/runners";
import { serverActions } from "../../data/instance-actions/servers";
import { teamActions } from "../../data/instance-actions/teams";
import { usageActions } from "../../data/instance-actions/usage";
import { userActions } from "../../data/instance-actions/users";
import { V1Error } from "./v1";

export interface InstanceContext {
  // What the action's Activity row and author columns name.
  actor: string;
  // Who clicked, null with nobody on the request.
  userId: string | null;
  slug: string;
}

const RUNNERS: Partial<InstanceRunners<InstanceAction>> = {
  ...userActions,
  ...teamActions,
  ...usageActions,
  ...appActions,
  ...networkActions,
  ...serverActions,
  ...platformActions,
  "destinations.approve": destinations,
};

/** Runs one instance action inside `execute`, on input its schema passed: lib/data/instance-actions checks the badge. */
export async function runInstance(
  action: InstanceAction,
  input: unknown,
  ctx: InstanceContext,
): Promise<unknown> {
  const run = RUNNERS[action];
  if (!run) throw new V1Error("UNAVAILABLE", `${action} is not supported yet.`);
  return run(input as never, ctx);
}

async function destinations(
  input: InstanceInput<"destinations.approve">,
  { slug, userId }: InstanceContext,
) {
  if (input.op === "list") return listDestinations(slug);
  if (input.op === "remove") return removeDestination(slug, input.origin);
  if (!userId)
    throw new V1Error("FORBIDDEN", "Only a person's click approves.");
  return approveDestination(slug, input, { userId });
}
