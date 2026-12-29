import "server-only";

import type { Manifest } from "@deplocloud/sdk/manifest";
import { and, eq } from "drizzle-orm";

import { encryptSecret } from "../../crypto";
import type { DbTx } from "../../db/client";
import { extensionSettings } from "../../db/schema/control-plane/extensions";
import {
  type Decision,
  executeOwn,
  judgeSettingWrite,
} from "../../extensions/judge";
import {
  isDestinationSetting,
  storedSettings,
} from "../../extensions/settings";
import { userError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import { currentIdentity } from "../../auth/request-context";
import { getCurrentUser } from "../../auth/current-user";
import { settingsPermission } from "../../extensions/settings-permission";
import { isInstanceAdmin, userInstanceGrants } from "../../membership";
import { cache } from "../../request-cache";
import { assertSafeOutboundUrl } from "../../outbound-url";

const MAX_VALUE = 4096;

type SettingType = "string" | "secret" | "url";

/** One setting of an extension as whoever may change it sees it: a secret says only whether it is set. */
export interface ExtensionSetting {
  name: string;
  type: SettingType;
  label: string;
  required: boolean;
  // The extension sends requests to this address, so it can be allowed to be a private one.
  destination: boolean;
  set: boolean;
  value: string | null;
  allowPrivate: boolean;
}

/** An empty value clears the setting; one left out of the list stays as it is. */
export interface SettingChange {
  name: string;
  value?: string | null;
  allowPrivate?: boolean | null;
}

/** Which extensions' settings the caller may change, by slug: all for an instance admin, else those this person was given. */
export const settingsEditor = cache(
  async (): Promise<(slug: string) => boolean> => {
    if (await isInstanceAdmin()) return () => true;
    const user = await getCurrentUser();
    const id = currentIdentity();
    // Given to the person at the panel: an API token or an extension of theirs never holds it.
    if (!user || id?.token || id?.extension) return () => false;
    const held = new Set(await userInstanceGrants(user.id));
    return (slug) => held.has(settingsPermission(slug));
  },
);

export async function extensionSettingsOf(
  m: Manifest,
): Promise<ExtensionSetting[]> {
  const stored = await storedSettings(m.slug, m.settings);
  return (
    Object.entries(m.settings ?? {})
      .map(([name, s]) => {
        const now = stored.get(name);
        return {
          name,
          type: s.type,
          label: s.label,
          required: s.required ?? false,
          destination: isDestinationSetting(m, name),
          set: now !== undefined,
          value: s.type === "secret" ? null : (now?.value ?? null),
          allowPrivate: now?.allowPrivate ?? false,
        };
      })
      // The stored manifest is jsonb, which keeps no order of its own.
      .sort(
        (a, b) =>
          Number(b.required) - Number(a.required) ||
          a.label.localeCompare(b.label),
      )
  );
}

export interface CheckedChange {
  name: string;
  type: SettingType;
  value: string;
  allowPrivate: boolean;
}

/** The changes as they will be stored; refuses an unknown name, a bad address and a required setting left empty. */
export async function checkSettingChanges(
  m: Manifest,
  changes: readonly SettingChange[],
): Promise<CheckedChange[]> {
  if (!(await settingsEditor())(m.slug))
    throw userError("access.instanceAdminOnly");
  const now = await extensionSettingsOf(m);
  const checked = await Promise.all(
    changes.map(async (c): Promise<CheckedChange> => {
      const s = now.find((x) => x.name === c.name);
      if (!s) throw userError("instance.extensions.settingUnknown");
      const value = c.value?.trim() ?? "";
      if (value.length > MAX_VALUE)
        throw userError("instance.extensions.settingTooLong", {
          label: s.label,
          max: MAX_VALUE,
        });
      const allowPrivate = s.destination && c.allowPrivate === true;
      if (s.type === "url" && value)
        await checkUrl(value, s.label, s.destination, allowPrivate);
      return { name: s.name, type: s.type, value, allowPrivate };
    }),
  );
  const missing = now.find((s) => {
    const change = checked.find((c) => c.name === s.name);
    return s.required && !(change ? change.value : s.set);
  });
  if (missing)
    throw userError("instance.extensions.settingRequired", {
      label: missing.label,
    });
  return checked;
}

async function checkUrl(
  value: string,
  label: string,
  destination: boolean,
  allowPrivate: boolean,
): Promise<void> {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || url.username || url.password)
    throw userError("domains.address.invalidUrl", { label });
  if (url.protocol !== "https:" && (destination || url.protocol !== "http:"))
    throw userError("domains.address.scheme", {
      label,
      scheme: destination ? "https" : "http(s)",
    });
  // Judged again where the connection opens, private or not (lib/outbound-url).
  if (destination && !allowPrivate) await assertSafeOutboundUrl(value, label);
}

type JudgedChange = CheckedChange & { decision: Decision };

/** One decision per change, in the extension's log before anything is written. */
export async function judgeSettings(
  installationId: string,
  changes: readonly CheckedChange[],
): Promise<JudgedChange[]> {
  const judged: JudgedChange[] = [];
  for (const c of changes)
    judged.push({
      ...c,
      decision: await judgeSettingWrite(installationId, c.name),
    });
  return judged;
}

export async function writeSettings(
  tx: DbTx,
  changes: readonly JudgedChange[],
): Promise<void> {
  for (const { decision, name, type, value, allowPrivate } of changes)
    await executeOwn(decision, async (slug) => {
      if (!value) {
        await tx
          .delete(extensionSettings)
          .where(
            and(
              eq(extensionSettings.slug, slug),
              eq(extensionSettings.name, name),
            ),
          );
        return;
      }
      const row = {
        type,
        valueEnc: encryptSecret(value),
        allowPrivate,
        updatedAt: nowIso(),
      };
      await tx
        .insert(extensionSettings)
        .values({ slug, name, ...row })
        .onConflictDoUpdate({
          target: [extensionSettings.slug, extensionSettings.name],
          set: row,
        });
    });
}
