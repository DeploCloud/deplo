import "server-only";

import { normalizePath } from "../../migration/map/volume-discovery";
import type { PairedHostMount } from "../../migration/map/volume-pairing";

import type { Landed } from "./landed-targets";
import { reportText } from "../../migration/report-text";

export function missingVolumeMessage(
  name: string,
  serviceName: string,
  running: boolean,
): string {
  return reportText(running ? "host.volumeGone" : "host.volumeNeverMade", {
    volume: name,
    service: serviceName,
  });
}

export function sharedPathNote(
  owner: { name: string; path: string },
  targetPath: string,
): string {
  return reportText("path.clash", {
    path: targetPath,
    app: owner.name,
    appPath: owner.path,
  });
}

// Binds beside the stack need no host grant only when no server of this Deplo holds them.
export function bindsCopyFreely(
  binds: PairedHostMount[],
  hostsNothing: boolean,
): boolean {
  return binds.every((b) => b.stackRelative) && hostsNothing;
}

export function bindNote(
  bind: PairedHostMount,
  inPlace: boolean,
  copiesFreely: boolean,
): string {
  if (inPlace) return reportText("path.samePlace", { path: bind.sourcePath });
  return reportText("path.kind", {
    where: bind.stackRelative ? "stack" : "server",
    allowed: copiesFreely ? "yes" : "no",
  });
}

export function unfilledStackBinds(
  landed: Landed,
  binds: PairedHostMount[],
): string[] {
  return landed.hostMounts
    .filter(
      (m) =>
        m.stackRelative &&
        !binds.some((b) => b.targetPath === m.hostPath) &&
        !landed.fileMounts.has(normalizePath(m.mountPath)),
    )
    .map((m) => reportText("path.stackFolderUnknown", { path: m.mountPath }));
}
