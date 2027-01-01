// A database answers at `db-<slug>`, unique per server only: two old servers can each have one, and one server here cannot.
interface ClashServer {
  id: string;
  name: string;
  databaseHosts?: { id: string; name: string; host: string }[];
}

function listOf(names: string[], last: string): string {
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} ${last} ${names.at(-1)}`;
}

export interface DatabaseClash {
  databases: { name: string; server: string }[];
  host: string;
  target: string;
  from: string[];
}

function inEnglish({ databases, host, target, from }: DatabaseClash): string {
  const names = databases.map((d) => `${d.name} (on ${d.server})`);
  return `The databases ${listOf(names, "and")} ${names.length === 2 ? "both" : "all"} answer at ${host}, so they cannot share ${target}: choose another server here for ${listOf(from, "or")}.`;
}

// One sentence per database address that two old servers would bring onto one server here.
export function databaseClashes(
  servers: ClashServer[],
  targetOf: (oldServerId: string) => string | null | undefined,
  targetName: (serverId: string) => string,
  say: (clash: DatabaseClash) => string = inEnglish,
): string[] {
  const groups = new Map<string, DatabaseClash>();
  for (const s of servers) {
    const to = targetOf(s.id);
    if (!to) continue;
    for (const d of s.databaseHosts ?? []) {
      const key = `${to}\u0000${d.host}`;
      const g = groups.get(key) ?? {
        databases: [],
        host: d.host,
        target: targetName(to),
        from: [],
      };
      g.databases.push({ name: d.name, server: s.name });
      if (!g.from.includes(s.name)) g.from.push(s.name);
      groups.set(key, g);
    }
  }
  return [...groups.values()].filter((g) => g.from.length > 1).map(say);
}
