import type { ServerRole } from "./server-role-options";

export type AddressMode = "ipv4" | "ipv6" | "manual";

export type ServerSettings = {
  name: string;
  allTeams: boolean;
  teamIds: string[];
  role: ServerRole;
  concurrency: string;
  buildFallback: boolean;
  addressMode: AddressMode;
  manualAddress: string;
  /** Empty until the server's agent has said which zone it runs in. */
  timezone: string;
};

export type SettingsChange =
  | "name"
  | "access"
  | "role"
  | "concurrency"
  | "buildFallback"
  | "address"
  | "timezone";

const sameSet = (a: string[], b: string[]) =>
  [...a].sort().join() === [...b].sort().join();

/** What Save has to write, in the order it writes it. */
export function settingsChanges(
  saved: ServerSettings,
  draft: ServerSettings,
): SettingsChange[] {
  const out: SettingsChange[] = [];
  if (draft.name.trim() !== saved.name) out.push("name");
  if (
    draft.allTeams !== saved.allTeams ||
    (!draft.allTeams && !sameSet(draft.teamIds, saved.teamIds))
  )
    out.push("access");
  if (draft.role !== saved.role) out.push("role");
  if (draft.concurrency.trim() !== saved.concurrency) out.push("concurrency");
  if (draft.buildFallback !== saved.buildFallback) out.push("buildFallback");
  if (
    draft.addressMode !== saved.addressMode ||
    (draft.addressMode === "manual" &&
      draft.manualAddress.trim() !== saved.manualAddress)
  )
    out.push("address");
  if (draft.timezone && draft.timezone !== saved.timezone) out.push("timezone");
  return out;
}

/** A whole number of deploys between 1 and 50, or null. */
export function concurrencyValue(raw: string): number | null {
  const n = Number(raw.trim());
  return raw.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 50
    ? n
    : null;
}

/** Moves the fields the user has not touched onto the newly saved values. */
export function rebaseDraft(
  before: ServerSettings,
  after: ServerSettings,
  draft: ServerSettings,
): ServerSettings {
  const out = { ...draft } as Record<keyof ServerSettings, unknown>;
  for (const key of Object.keys(after) as (keyof ServerSettings)[])
    if (JSON.stringify(draft[key]) === JSON.stringify(before[key]))
      out[key] = after[key];
  return out as ServerSettings;
}

/** Why picking `role` needs a word first, or null when it can simply be picked. */
export function roleWarning(
  server: { role: ServerRole; dockerVersion: string },
  role: ServerRole,
  inUse: boolean,
): "noDocker" | "inUse" | "noProxy" | null {
  if (server.role === "storage" && !server.dockerVersion)
    return role === "storage" ? null : "noDocker";
  // setServerRole refuses a server that still runs apps or databases.
  if (role !== "everything" && server.role === "everything")
    return inUse ? "inUse" : null;
  if (role === "everything" && server.role === "build") return "noProxy";
  return null;
}
