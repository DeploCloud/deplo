import "server-only";

import type { InstancePermission } from "../../extensions/catalog";
import { userError } from "../../i18n/user-error";
import { extensionAlone } from "../../membership";

/** The gate of every instance action: an extension alone, on the badge of this one permission (ADR-0053). A person, an instance admin included, never passes. */
export function requireInstanceBadge(p: InstancePermission): { slug: string } {
  const badge = extensionAlone()?.badge;
  if (badge?.instancePermission !== p)
    throw userError("access.instanceAdminOnly");
  return { slug: badge.slug };
}
