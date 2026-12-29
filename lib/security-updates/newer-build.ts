import "server-only";

import { workloadImages } from "../db/schema/control-plane/security-updates";
import { builtByDeplo } from "./fix-kind";
import { repositoryOf } from "./registry-check";

// The newer build Update would bring: the same tag's newer digest, else the newer tag's.
export function candidateTarget(
  w: Pick<
    typeof workloadImages.$inferSelect,
    | "imageRef"
    | "repoDigest"
    | "registryStatus"
    | "registryDigest"
    | "newerTagDigest"
  >,
): string | null {
  if (builtByDeplo(w.imageRef) || w.registryStatus !== "ok") return null;
  const repo = repositoryOf(w.imageRef);
  if (w.registryDigest && w.repoDigest && w.registryDigest !== w.repoDigest)
    return `${repo}@${w.registryDigest}`;
  return w.newerTagDigest ? `${repo}@${w.newerTagDigest}` : null;
}

type NewerState = Pick<
  typeof workloadImages.$inferSelect,
  | "imageRef"
  | "repoDigest"
  | "registryStatus"
  | "registryDigest"
  | "newerTag"
  | "newerTagDigest"
  | "candidateRef"
  | "candidateStatus"
>;

// The version this workload's own image would move to; null when the same tag got a newer build.
export function newerVersion(w: NewerState): string | null {
  const moved =
    w.registryDigest && w.repoDigest && w.registryDigest !== w.repoDigest;
  return moved ? null : w.newerTag;
}

// The newer build was pulled and could not be read: no answer until the next try a day later.
export function newerUnreadable(w: NewerState): boolean {
  const target = candidateTarget(w);
  return (
    !!target &&
    w.candidateRef === target &&
    !!w.candidateStatus &&
    w.candidateStatus !== "ok" &&
    w.candidateStatus !== "busy"
  );
}
