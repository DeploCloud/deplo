import "server-only";

import { boundsRefusal } from "../data/team-lifecycle/bounds";
import { messagesFor } from "../i18n/catalog";
import { DEFAULT_LOCALE, type Locale } from "../i18n/locales";
import { UserError, userError } from "../i18n/user-error";
import { CAPABILITY_META } from "../membership-shared";
import type { Capability } from "../types/identity";

/** The refusal for a capability a member lacks: the team's or App's suspension or plan first, else `otherwise`. */
export async function missingCapability(
  teamId: string,
  cap: Capability,
  otherwise: () => UserError,
  appId?: string,
): Promise<UserError> {
  const why = await boundsRefusal(teamId, cap, appId);
  if (why === "suspended") return userError("teams.suspended.readOnly");
  if (why === "appSuspended") return userError("apps.suspended.readOnly");
  if (why)
    return userError(`access.${why}`, { permission: permissionName(cap) });
  return otherwise();
}

// English names a permission inside its sentence; a translation quotes the label its picker shows.
export function permissionName(
  cap: Capability,
  english = CAPABILITY_META[cap].label.toLowerCase(),
) {
  return (locale: Locale): string =>
    locale === DEFAULT_LOCALE
      ? english
      : ((
          messagesFor(locale).permissions.caps as Record<
            string,
            { label: string } | undefined
          >
        )[cap]?.label ?? CAPABILITY_META[cap].label);
}
