import { readFileSync } from "node:fs";
import { hostname } from "node:os";

// The installer fixes the hostname (scheduler leases), so the container id is read off Docker's /etc/hostname mount.
export function ownContainerHint(mountinfo = readMountinfo()): string {
  return (
    / \/\S*\/containers\/([0-9a-f]{64})\/hostname \/etc\/hostname /.exec(
      mountinfo,
    )?.[1] ?? hostname()
  );
}

function readMountinfo(): string {
  try {
    return readFileSync("/proc/self/mountinfo", "utf8");
  } catch {
    return "";
  }
}
