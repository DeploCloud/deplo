import assert from "node:assert/strict";

import {
  type InstanceAction,
  instanceInputs,
  type InstanceInput,
  type InstanceOutputs,
} from "@deplocloud/sdk/manifest";

import {
  type Clicker,
  runWithIdentity,
  type RequestIdentity,
} from "../../auth/request-context";
import { INSTANCE_ACTIONS } from "../../extensions/catalog";
import { HOSTING_EXT, withInstanceBadge } from "./instance-test-helpers";
import type { InstanceRunners } from "./runners";

/** Runs an action as the Executor does: on the parsed input, under its own badge. */
export const runner =
  <M extends InstanceAction>(actions: InstanceRunners<M>) =>
  <A extends M>(
    action: A,
    input: InstanceInput<A>,
    clicker?: Clicker,
  ): Promise<InstanceOutputs[A]> =>
    withInstanceBadge(
      action,
      () =>
        actions[action](instanceInputs[action].parse(input) as never, {
          actor: clicker ? `${clicker.name} via hosting` : "hosting",
          userId: clicker?.id ?? null,
          slug: "hosting",
        }),
      { clicker },
    );

/** Every action of the map refuses whoever is not on its own badge: `admin` is an instance admin of `teamId`. */
export async function assertOnlyItsBadge<M extends InstanceAction>(
  actions: InstanceRunners<M>,
  on: { admin: string; teamId: string },
): Promise<void> {
  const extension = {
    slug: "hosting",
    installationId: HOSTING_EXT,
    scope: null,
  };
  for (const action of Object.keys(actions) as M[]) {
    const other = Object.values(INSTANCE_ACTIONS)
      .map((a) => a.permission)
      .find((p) => p !== INSTANCE_ACTIONS[action].permission)!;
    const wrong: Record<string, RequestIdentity> = {
      person: { userId: on.admin, teamId: on.teamId },
      token: {
        userId: on.admin,
        teamId: on.teamId,
        token: { id: "tok_1", capabilities: ["view"], scope: null },
      } as RequestIdentity,
      "another permission": {
        teamId: "",
        extension: {
          ...extension,
          capability: null,
          instancePermission: other,
        },
      },
      "a Capability alone": {
        teamId: on.teamId,
        extension: { ...extension, capability: "manage_team" },
      },
    };
    for (const [who, identity] of Object.entries(wrong))
      await assert.rejects(
        runWithIdentity(identity, () =>
          actions[action]({} as never, {
            actor: "x",
            userId: null,
            slug: "hosting",
          }),
        ),
        (e: { key?: string }) => e.key === "access.instanceAdminOnly",
        `${action} by ${who}`,
      );
  }
}
