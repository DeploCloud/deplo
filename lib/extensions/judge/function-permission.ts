import "server-only";

import {
  type ActionPermission,
  type Manifest,
  NEVER_GRANTED,
} from "@deplocloud/sdk/manifest";
import { NODE_GRANTABLE_CAPABILITIES } from "../../membership-shared";
import { ALL_CAPABILITIES, type Capability } from "../../types/identity";

// The extension's own permissions this click could have used: one of reach `resource` on the resource it names.
export const heldPermissions = (
  action: ActionPermission | null,
  person: FunctionPerson,
  manifest: Partial<Manifest>,
): string[] =>
  (manifest.user_permissions ?? [])
    .filter(
      ({ name, reach }) =>
        functionPermissionProblem(
          {
            permission: name,
            resource: reach === "resource" ? action?.resource : undefined,
          },
          person,
          manifest,
        ) === null,
    )
    .map((u) => u.name);

/** Who clicks, as filter 3 reads them: their effective capabilities and function permissions, and reach. */
export interface FunctionPerson {
  capabilities: readonly Capability[];
  extensionPermissions: readonly string[];
  wholeTeam: boolean;
  instanceAdmin: boolean;
  // Staff of a Deplo with Origin with no second factor: no function of reach `instance` is theirs to click.
  needsTwoFactor: boolean;
  // Whether their reach covers the resource the click names; left out when nothing names one (the sidebar).
  reachesResource?: boolean;
}

/** Filter 3 on a member: why the function's permission does not let them click it, or null. */
export function functionPermissionProblem(
  action: ActionPermission | null,
  person: FunctionPerson,
  manifest: Partial<Manifest>,
): string | null {
  if (action === null) return "the function is not in the manifest";
  const permission = action.permission;
  if ((NEVER_GRANTED as readonly string[]).includes(permission))
    return "the function's permission is never granted";
  if (permission.startsWith("ext."))
    return extensionPermissionProblem(action, person, manifest);
  if (action.resource) return "a Deplo capability names no resource";
  if (!(ALL_CAPABILITIES as string[]).includes(permission))
    return "the function's permission is unknown";
  if (
    permission !== "view" &&
    !person.capabilities.includes(permission as Capability)
  )
    return "the person lacks the function's permission";
  // A capability a role can hold on part of the team passes only team-wide: never matched to a resource (2026-12-20).
  // `view` is the exception: being a member is enough (extension-permissions.md).
  if (
    permission !== "view" &&
    (NODE_GRANTABLE_CAPABILITIES as string[]).includes(permission) &&
    !person.wholeTeam
  )
    return "the person's role reaches only part of the team";
  return null;
}

function extensionPermissionProblem(
  { permission, resource }: ActionPermission,
  person: FunctionPerson,
  manifest: Partial<Manifest>,
): string | null {
  if (!permission.startsWith(`ext.${manifest.slug}.`))
    return "the function's permission belongs to another extension";
  const declared = manifest.user_permissions?.find(
    (u) => u.name === permission,
  );
  if (!declared) return "the function's permission is not declared";
  if (resource && declared.reach !== "resource")
    return "only a resource permission names a resource";
  // Given person by person from their account, or held by an instance admin (decisions §4i).
  if (declared.reach === "instance") {
    if (person.needsTwoFactor) return "the person has no second factor";
    return person.instanceAdmin ||
      person.extensionPermissions.includes(permission)
      ? null
      : "the person lacks the function's permission";
  }
  if (!person.extensionPermissions.includes(permission))
    return "the person lacks the function's permission";
  if (declared.reach === "resource" && resource)
    return person.reachesResource === false
      ? "the person's reach does not cover the resource"
      : null;
  if (!person.wholeTeam)
    return "the person's role reaches only part of the team";
  return null;
}
