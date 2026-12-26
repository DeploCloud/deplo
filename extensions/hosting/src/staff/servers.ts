import type { ServerCapacity } from "@deplocloud/sdk/manifest";
import { attempt, call } from "../shared/host";
import { logStaff } from "../shared/log";
import { type Fn, ok, refuse } from "../shared/types";
import { scan } from "./ips";

export interface ServerRow extends ServerCapacity {
  /** What our services on it were sold: `room` also counts what others hold. */
  sold: { cpuMillis: number; memoryMb: number; diskGb: number };
  services: number;
  /** Null when Deplo did not say. */
  vcpusPerCore: number | null;
  /** The person who asks may accept it, or stop. */
  mayAccept: boolean;
}

const list: Fn<Record<string, never>, ServerRow[]> = async (_, who) => {
  const mayAccept = !!who?.permissions.includes("ext.hosting.manage_servers");
  const [servers, deplo] = await Promise.all([
    call("servers.capacity", {}),
    attempt("hosting.settings.write", { op: "read" }),
  ]);
  const rows = servers.map((s) => ({
    ...s,
    sold: { cpuMillis: 0, memoryMb: 0, diskGb: 0 },
    services: 0,
    vcpusPerCore: deplo.value?.cpuOvercommit ?? null,
    mayAccept,
  }));
  // The whole table: every service kept here would be thousands of rows for three sums.
  await scan(
    "services",
    ["server_id", "state", "cpu_millis", "memory_mb", "disk_gb"],
    (s) => {
      const server = rows.find((r) => r.serverId === s.server_id);
      if (!server || s.state === "deleted" || s.state === "failed")
        return false;
      server.services++;
      server.sold.cpuMillis += s.cpu_millis ?? 0;
      server.sold.memoryMb += s.memory_mb ?? 0;
      server.sold.diskGb += s.disk_gb ?? 0;
      return false;
    },
  );
  return ok(rows);
};

const accept: Fn<{ serverId: string; accepted: boolean }, null> = async (
  { serverId, accepted },
  who,
) => {
  const done = await attempt("servers.accept", { serverId, accepted });
  if (done.code === "NOT_FOUND")
    return refuse("server_not_found", "provider", "There is no such server.");
  if (done.code === "UNAVAILABLE")
    return refuse(
      "server_unreachable",
      "provider",
      "The server does not answer. Try again when it is back.",
    );
  if (done.code)
    return refuse("unavailable", "deplo", "It was not saved. Try again.");
  const { value: servers } = await attempt("servers.capacity", {});
  await logStaff(
    who,
    "servers.accept",
    servers?.find((s) => s.serverId === serverId)?.name ?? serverId,
    accepted ? "accepted" : "no longer accepted",
  );
  return ok(null);
};

export const functions = { "servers.list": list, "servers.accept": accept };
