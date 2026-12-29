import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { dataDir } from "../../data-dir";

// build: developer mode's commit, before the installer runs. The rest are install.sh's own.
export const UPDATE_STEPS = [
  "build",
  "check",
  "backup",
  "download",
  "restart",
  "start",
] as const;
export type UpdateStep = (typeof UPDATE_STEPS)[number];

// install.sh writes it at each step. KEEP IN SYNC with STEP_NOTE there.
const NOTE = "update-step";

/** A `key=value` file install.sh left for the panel; empty when there is none. */
export async function readNote(name: string): Promise<Map<string, string>> {
  const text = await readFile(join(dataDir(), name), "utf8").catch(() => "");
  const fields = new Map<string, string>();
  for (const line of text.split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) fields.set(line.slice(0, at), line.slice(at + 1).trim());
  }
  return fields;
}

export const asUpdateStep = (value: string | undefined): UpdateStep | null =>
  UPDATE_STEPS.find((s) => s === value) ?? null;

/** Where the update started at `since` is; null while the installer has not said. */
export async function readUpdateStep(
  since: string,
): Promise<UpdateStep | null> {
  const fields = await readNote(NOTE);
  // An update that failed leaves its note behind, and the note counts whole seconds.
  const started = Math.floor(Date.parse(since) / 1000) * 1000;
  if (!(Date.parse(fields.get("at") ?? "") >= started)) return null;
  return asUpdateStep(fields.get("step"));
}
