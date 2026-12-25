import { interpolates } from "../compose-lint/document";
import { userError } from "../../i18n/user-error";

// DEP-282: a stack's ports land on the App's own address, never on every address of a shared server.
export interface PortBinding {
  /** Where a port without an address goes; null when the App holds none. */
  address: string | null;
  /** Every address the team holds on the server: the only ones a `host_ip` may name. */
  owned: readonly string[];
  /** The hosting profile: a port needs an address of the team's. */
  required: boolean;
}

const bare = (ip: string) =>
  ip
    .trim()
    .replace(/^\[(.*)\]$/, "$1")
    .toLowerCase();
const bracket = (ip: string) => (ip.includes(":") ? `[${ip}]` : ip);

function checkOwned(service: string, ip: string, b: PortBinding): void {
  if (interpolates(ip))
    throw userError("apps.compose.portAddressFromVariable", { service });
  if (!b.owned.map(bare).includes(bare(ip)))
    throw userError("apps.compose.portAddressNotYours", {
      service,
      address: bare(ip),
    });
}

// Null leaves the entry as written: outside hosting, an App without an address of its own publishes as before.
function addressFor(service: string, b: PortBinding): string | null {
  if (!b.address && b.required)
    throw userError("apps.compose.portNeedsDedicatedIp", { service });
  return b.address ? bracket(b.address) : null;
}

// Docker reads the last two fields as ports and everything before them as the address; `${...}` hides colons.
function splitShort(entry: string): { ip: string; rest: string } {
  const masked = entry.replace(/\$\{[^}]*\}/g, (m) =>
    m.replace(/:/g, "\u0000"),
  );
  if (masked.startsWith("[")) {
    const end = masked.indexOf("]:");
    if (end > 0)
      return { ip: entry.slice(0, end + 1), rest: entry.slice(end + 2) };
  }
  const fields = masked.split("/")[0].split(":");
  if (fields.length < 3) return { ip: "", rest: entry };
  const ipLength = fields.slice(0, -2).join(":").length;
  return { ip: entry.slice(0, ipLength), rest: entry.slice(ipLength + 1) };
}

function bindOne(service: string, entry: unknown, b: PortBinding): unknown {
  if (typeof entry === "number") {
    const address = addressFor(service, b);
    return address ? `${address}::${entry}` : entry;
  }
  if (typeof entry === "string") {
    const { ip, rest } = splitShort(entry.trim());
    if (ip) {
      checkOwned(service, ip, b);
      return entry;
    }
    const address = addressFor(service, b);
    if (!address) return entry;
    // "80" alone publishes a random host port: it still takes the address.
    return rest.split("/")[0].includes(":")
      ? `${address}:${rest}`
      : `${address}::${rest}`;
  }
  if (entry && typeof entry === "object") {
    const long = entry as { host_ip?: unknown };
    if (long.host_ip != null && String(long.host_ip).trim() !== "") {
      checkOwned(service, String(long.host_ip), b);
      return entry;
    }
    const address = addressFor(service, b);
    return address ? { ...long, host_ip: bare(address) } : entry;
  }
  return entry;
}

/** Puts every published port of a service on the App's address, refusing one on an address the team does not hold. */
export function bindServicePorts(
  service: string,
  ports: unknown,
  b: PortBinding,
): unknown {
  if (!Array.isArray(ports)) return ports;
  if (!b.address && !b.required && b.owned.length === 0) return ports;
  return ports.map((p) => (p == null || p === "" ? p : bindOne(service, p, b)));
}
