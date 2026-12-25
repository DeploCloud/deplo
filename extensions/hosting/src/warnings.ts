import { attempt } from "./shared/host";
import { queueCallback } from "./shared/outbox";
import { update } from "./shared/store";
import type { ServiceRow } from "./shared/types";

const MIB = 1024 ** 2;
const WARN_AT = 0.8;
/** The most `warnFull` asks of Deplo besides reading the usage. */
export const WARN_CALLS = 9;

/** Bytes used by this service alone; null is not measured, or nobody can say whose they are. */
async function measured({ mode, team_id: teamId, app_id: appId }: ServiceRow) {
  const managed = mode === "managed";
  if (!teamId || (!managed && !appId)) return null;
  const { value } = await attempt("usage.read", {
    teamId,
    ...(managed ? {} : { appId: appId! }),
  });
  if (!value) return null;
  return {
    disk: (managed ? value.usage : value.app)?.diskBytes ?? null,
    // shortcut: backups are measured by team, split them when usage.read has them by App
    backup: managed || value.appCount === 1 ? value.backupBytes : null,
  };
}

/** Tells the billing, once a month for each resource, of a service that filled 80% of it. True when it did. */
export async function warnFull(s: ServiceRow): Promise<boolean> {
  if (s.state !== "active" && s.state !== "suspended") return false;
  const used = await measured(s);
  if (!used) return false;
  const month = new Date().toISOString().slice(0, 7);
  const warned: Record<string, string> = JSON.parse(s.warned_json);
  let told = false;
  for (const resource of ["disk", "backup"] as const) {
    const bytes = used[resource];
    const sold_mb = (s[`${resource}_gb`] ?? 0) * 1024;
    if (!sold_mb || bytes === null || bytes < WARN_AT * sold_mb * MIB) continue;
    if (warned[resource] === month) continue;
    await queueCallback(s, "service.usage_warning", `${resource} ${month}`, {
      warning: { resource, used_mb: Math.floor(bytes / MIB), sold_mb },
    });
    warned[resource] = month;
    told = true;
  }
  if (told)
    await update(
      "services",
      { id: s.id },
      { warned_json: JSON.stringify(warned) },
    );
  return told;
}
