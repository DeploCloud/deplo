import { interpolates } from "../compose-lint/document";
import { isLoopbackIp } from "../domains";
import { userError } from "../../i18n/user-error";

export interface PortBinding {
  /** Where a port without an address goes; null when the App holds none. */
  address: string | null;
  /** Every address the team holds on the server: the only ones a `host_ip` may name. */
  owned: readonly string[];
  /** A port needs an address of the team's (`portsNeedAddress`). */
  required: boolean;
  /** Outside hosting: a port written on the server itself stays, whatever address the team holds or gave back. */
  keepLoopback?: boolean;
  /** A render, not a save: a port with no address of the team's to go on is left out. */
  drop?: boolean;
  /** Addresses there that are not this App's, or not any more: a port written on one is read as written on none. */
  released?: readonly string[];
}

const DROP = Symbol("drop");

const bare = (ip: string) =>
  ip
    .trim()
    .replace(/^\[(.*)\]$/, "$1")
    .toLowerCase();
const bracket = (ip: string) => (ip.includes(":") ? `[${ip}]` : ip);

function checkOwned(service: string, ip: string, b: PortBinding): void {
  if (interpolates(ip))
    throw userError("apps.compose.portAddressFromVariable", { service });
  if (b.keepLoopback && isLoopbackIp(bare(ip))) return;
  if (!b.owned.map(bare).includes(bare(ip)))
    throw userError("apps.compose.portAddressNotYours", {
      service,
      address: bare(ip),
    });
}

// Null leaves the entry as written: outside hosting, an App without an address of its own publishes as before.
function addressFor(
  service: string,
  b: PortBinding,
): string | null | typeof DROP {
  if (!b.address && b.required) {
    if (b.drop) return DROP;
    throw userError("apps.compose.portNeedsDedicatedIp", { service });
  }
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
    if (address === DROP) return DROP;
    return address ? `${address}::${entry}` : entry;
  }
  if (typeof entry === "string") {
    const { ip, rest } = splitShort(entry.trim());
    if (ip) {
      checkOwned(service, ip, b);
      return entry;
    }
    const address = addressFor(service, b);
    if (address === DROP) return DROP;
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
    if (address === DROP) return DROP;
    return address ? { ...long, host_ip: bare(address) } : entry;
  }
  return entry;
}

function offReleased(entry: unknown, released: readonly string[]): unknown {
  const gone = (ip: unknown) =>
    ip != null && released.map(bare).includes(bare(String(ip)));
  if (typeof entry === "string") {
    const { ip, rest } = splitShort(entry.trim());
    return ip && gone(ip) ? rest : entry;
  }
  if (entry && typeof entry === "object") {
    const { host_ip, ...long } = entry as { host_ip?: unknown };
    return gone(host_ip) ? long : entry;
  }
  return entry;
}

function writtenIp(entry: unknown): string {
  if (typeof entry === "string") return splitShort(entry.trim()).ip;
  return entry && typeof entry === "object"
    ? String((entry as { host_ip?: unknown }).host_ip ?? "")
    : "";
}

/** Whether a published port sits on that address; one named by a variable may. */
export function portIsOn(entry: unknown, address: string): boolean {
  const ip = writtenIp(entry);
  return interpolates(ip) || bare(ip) === bare(address);
}

/** Puts every published port of a service on the App's address, refusing one on an address the team does not hold. */
export function bindServicePorts(
  service: string,
  ports: unknown,
  b: PortBinding,
): unknown {
  if (!Array.isArray(ports)) return ports;
  const entries = b.released?.length
    ? ports.map((p) => offReleased(p, b.released!))
    : ports;
  if (!b.address && !b.required && b.owned.length === 0) return entries;
  if (b.required && b.keepLoopback) {
    const kept = entries.filter((p) => isLoopbackIp(bare(writtenIp(p))));
    if (!b.drop && kept.length < entries.length)
      throw userError("apps.compose.portNeedsDedicatedIp", { service });
    return kept;
  }
  return entries
    .map((p) => (p == null || p === "" ? p : bindOne(service, p, b)))
    .filter((p) => p !== DROP);
}
