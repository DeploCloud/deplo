import { mapLimit } from "../../utils";
import type { SourceCredential } from "../source";
import {
  type CoolifyResourceGroup,
  getService as getServiceRow,
  listServerResources,
  listServers,
  listServices,
} from "./client";
import { coolifyIsPanelHost } from "./map/instance";
import { CoolifyHttpError } from "./request";

export const CONCURRENCY = 5;

// GET /servers/{uuid}/resources is the only reliable join: an application's destination_id is a network, not a machine.
export async function serverOfResource(
  c: SourceCredential,
): Promise<Map<string, string>> {
  const servers = await listServers(c);
  const out = new Map<string, string>();
  await mapLimit(servers, CONCURRENCY, async (s) => {
    const key = coolifyIsPanelHost(s) ? "" : s.uuid;
    for (const r of await listServerResources(c, s.uuid)) out.set(r.uuid, key);
  });
  return out;
}

interface ResourceIndex {
  serverOf: Map<string, string>;
  serviceIds: Set<string>;
}

const INDEX_TTL_MS = 60_000;
const indexes = new Map<
  string,
  { at: number; value: Promise<ResourceIndex> }
>();

export function resourceIndex(c: SourceCredential): Promise<ResourceIndex> {
  const key = JSON.stringify([c.baseUrl, c.apiKey]);
  const hit = indexes.get(key);
  if (hit && Date.now() - hit.at < INDEX_TTL_MS) return hit.value;
  const value = (async (): Promise<ResourceIndex> => {
    const [serverOf, services] = await Promise.all([
      serverOfResource(c),
      listServices(c),
    ]);
    return { serverOf, serviceIds: new Set(services.map((s) => s.uuid)) };
  })();
  indexes.set(key, { at: Date.now(), value });
  value.catch(() => indexes.delete(key));
  return value;
}

export function __resetCoolifyIndexForTest(): void {
  indexes.clear();
}

function groupOfKind(kind: string): CoolifyResourceGroup | null {
  if (kind === "application") return "applications";
  if (kind === "compose") return null;
  return "databases";
}

export async function resolveGroup(
  c: SourceCredential,
  kind: string,
  id: string,
): Promise<CoolifyResourceGroup> {
  const known = groupOfKind(kind);
  if (known) return known;
  const { serviceIds } = await resourceIndex(c);
  if (serviceIds.has(id)) return "services";
  try {
    await getServiceRow(c, id);
    return "services";
  } catch (e) {
    if (e instanceof CoolifyHttpError && e.status === 404)
      return "applications";
    throw e;
  }
}
