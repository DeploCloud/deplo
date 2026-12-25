import "server-only";

import type { InstanceAction, InstanceInput } from "@deplocloud/sdk/manifest";

import {
  approveDestination,
  listDestinations,
  removeDestination,
} from "../../data/extension-destinations";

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
) => Promise<unknown> = async (action, input, ctx) => {
  switch (action) {
    case "destinations.approve":
      return destinations(input as InstanceInput<typeof action>, ctx);
  }
  throw new V1Error("UNAVAILABLE", `${action} is not supported yet.`);
};

function destinations(
  input: InstanceInput<"destinations.approve">,
  { slug, userId }: InstanceContext,
) {
  if (input.op === "list") return listDestinations(slug);
  if (input.op === "remove") return removeDestination(slug, input.origin);
  if (!userId)
    throw new V1Error("FORBIDDEN", "Only a person's click approves.");
  return approveDestination(slug, input, { userId });
}
