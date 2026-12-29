import "server-only";

import { requireInstanceAdmin } from "../../membership";
import {
  bareVersion,
  DEPLO_DEV_BUILD,
  DEPLO_VERSION,
  isNewer,
  versionTag,
} from "../../version";
import { asUpdateStep, readNote, type UpdateStep } from "./step";

/** An update the installer stopped or rolled back, and why (ADR-0041). */
export interface RefusedUpdate {
  version: string | null;
  reason: string;
  at: string | null;
  step: UpdateStep | null;
}

// install.sh writes it after a rollback and removes it on its next success. KEEP IN SYNC with REFUSED_NOTE there.
const NOTE = "refused-update";

/** Until an update succeeds: the installer removes the note, and a version installed since hides it. */
export async function lastRefusedUpdate(): Promise<RefusedUpdate | null> {
  await requireInstanceAdmin();
  return readRefusedNote();
}

// Ungated: the update log reads it at boot, with no one signed in.
export async function readRefusedNote(): Promise<RefusedUpdate | null> {
  const fields = await readNote(NOTE);
  const reason = fields.get("reason")?.slice(0, 300);
  if (!reason) return null;
  const version = bareVersion(fields.get("version") ?? "") || null;
  // A dev build of a version is not that release yet.
  const installed = (v: string) =>
    DEPLO_DEV_BUILD ? isNewer(DEPLO_VERSION, v) : !isNewer(v, DEPLO_VERSION);
  if (version && installed(version)) return null;
  return {
    version: version && versionTag(version),
    reason,
    at: fields.get("at") || null,
    step: asUpdateStep(fields.get("step")),
  };
}
