import "server-only";

import {
  currentIdentity,
  type ExtensionBadge,
  narrowedScope,
} from "../auth/request-context";
import { teamBounds, withinBounds } from "../data/team-lifecycle/bounds";
import { boundedBy, PROJECT_SCOPED_CAPABILITIES } from "../membership-shared";
import type { Capability } from "../types/identity";

export function clampCapabilitiesToToken(
  caps: Capability[],
  userId: string,
  teamId: string,
): Capability[] {
  const id = currentIdentity();
  if (!id || id.userId !== userId) return caps;
  // On a click the badge decides, never the person's role (ADR-0053 §3, §6).
  if (id.extension) return badgeCapabilities(id.extension, id.teamId, teamId);
  if (!id.token || id.teamId !== teamId) return caps;
  const own = boundedBy(caps, id.token.capabilities);
  // Depth strips, breadth does not: a token holding this team WHOLLY keeps every capability it was given.
  return narrowedScope() ? boundedBy(own, PROJECT_SCOPED_CAPABILITIES) : own;
}

// A badge holds its one capability in the extension's own team, and nothing anywhere else.
function badgeCapabilities(
  badge: ExtensionBadge,
  badgeTeamId: string,
  teamId: string,
): Capability[] {
  if (badgeTeamId !== teamId || !badge.capability) return [];
  const own = [badge.capability];
  return narrowedScope() ? boundedBy(own, PROJECT_SCOPED_CAPABILITIES) : own;
}

/** An extension with nobody on the request: a cron, an event, a webhook. Its badge answers every gate. */
export function extensionAlone(): {
  teamId: string;
  badge: ExtensionBadge;
} | null {
  const id = currentIdentity();
  if (!id?.extension || id.userId !== undefined) return null;
  return { teamId: id.teamId, badge: id.extension };
}

/** What the extension's badge names in `teamId`, or null when a person is on the request. Its reach, not what it may do: see aloneHeld. */
export function aloneCapabilities(teamId: string): Capability[] | null {
  const alone = extensionAlone();
  return alone && badgeCapabilities(alone.badge, alone.teamId, teamId);
}

/** What the extension may do alone in `teamId`, or on one of its Apps: a suspended or closing team or App leaves it reading, like people; the ceiling does not bound it (decision 2026-12-25). */
export async function aloneHeld(
  teamId: string,
  appId?: string | null,
): Promise<Capability[] | null> {
  const caps = aloneCapabilities(teamId);
  if (!caps) return null;
  const bounds = await teamBounds(teamId);
  return withinBounds(caps, { ...bounds, ceiling: null }, appId);
}

// Instance-admin is opt-in PER TOKEN, never inherited from the person holding it; an extension never holds it.
export function tokenHoldsInstanceAdmin(): boolean {
  const id = currentIdentity();
  if (id?.extension) return false;
  return !id?.token || id.token.instanceAdmin;
}

/** Turns away only a token narrowed to part of the team, never a member who is. */
export function refuseNarrowedToken(what: string): void {
  if (narrowedScope())
    throw new Error(
      `This API token is limited to specific projects and can't access ${what}.`,
    );
}
