import { KEY_RE, parseEnvFile } from "../../env-file";

export interface EnvPair {
  key: string;
  value: string;
  note?: string;
}

// A source that hands variables over as pairs is taken as is; only `.env` text is parsed.
export function envEntriesOf(
  row:
    { env?: string | null; envEntries?: EnvPair[] | null } | null | undefined,
): EnvPair[] {
  return row?.envEntries ?? parseEnvBlob(row?.env);
}

export function parseEnvBlob(blob: string | null | undefined): EnvPair[] {
  return parseEnvFile(blob).filter((e) => KEY_RE.test(e.key));
}

export function renameDatabaseHosts(
  env: { key: string; value: string }[],
  hosts: Map<string, string>,
): string[] {
  const pairs = [...hosts]
    .filter(([from, to]) => from && to && from !== to && /[-_0-9]/.test(from))
    .sort((a, b) => b[0].length - a[0].length);
  if (pairs.length === 0) return [];
  const touched: string[] = [];
  for (const e of env) {
    let next = e.value;
    for (const [from, to] of pairs)
      next = next.replace(
        new RegExp(
          `(^|[^A-Za-z0-9._-])${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9._-])`,
          "gi",
        ),
        (_m, lead: string) => `${lead}${to}`,
      );
    if (next === e.value) continue;
    e.value = next;
    touched.push(e.key);
  }
  return touched;
}

export type SharedRefLevel = "team" | "project" | "environment" | "server";

export interface SharedRef {
  key: string;
  level: SharedRefLevel;
  sharedKey: string;
  whole: boolean;
}

const SHARED_REF =
  /\$?\{\{\s*(team|project|environment|server)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

export function sharedRefsIn(
  entries: { key: string; value: string }[],
): SharedRef[] {
  const out: SharedRef[] = [];
  for (const e of entries)
    for (const m of e.value.matchAll(SHARED_REF))
      out.push({
        key: e.key,
        level: m[1] as SharedRefLevel,
        sharedKey: m[2],
        whole: m[0] === e.value.trim(),
      });
  return out;
}

export function resolveSharedRefs(
  entries: { key: string; value: string }[],
  lookup: (level: SharedRefLevel, key: string) => string | undefined,
): { resolved: string[]; unresolved: string[] } {
  const resolved: string[] = [];
  const unresolved: string[] = [];
  for (const e of entries) {
    if (!e.value.includes("{{")) continue;
    let hit = false;
    let miss = false;
    e.value = e.value.replace(SHARED_REF, (whole, level, key: string) => {
      const v = lookup(level as SharedRefLevel, key);
      if (v === undefined) {
        miss = true;
        return whole;
      }
      hit = true;
      return v;
    });
    if (hit) resolved.push(e.key);
    if (miss) unresolved.push(e.key);
  }
  return { resolved, unresolved };
}

export function envNeedsInterpolation(
  entries: { key: string; value: string }[],
): string[] {
  return entries.filter((e) => e.value.includes("${{")).map((e) => e.key);
}

function hostTokenRe(name: string): RegExp {
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A user of the same name, before the @, stays: `postgres://app:secret@app/app`.
  return new RegExp(
    `(?<=://|@)${n}(?=[:/?#]|$)(?![^/?#\\s]*@)|^${n}(?=:\\d)`,
    "gi",
  );
}

const HOSTISH_TAIL = /(HOST|HOSTNAME|SERVER|ADDR|ADDRESS|ENDPOINT)$/i;

function isHostishKey(key: string): boolean {
  if (/^(HOST|HOSTNAME|SERVER|ADDR|ADDRESS|ENDPOINT)$/i.test(key)) return true;
  return key.includes("_") && HOSTISH_TAIL.test(key);
}

export function renameHostTokens(
  entries: { key: string; value: string }[],
  renames: Map<string, string>,
): string[] {
  if (renames.size === 0) return [];
  const touched: string[] = [];
  for (const e of entries) {
    let next = e.value;
    for (const [from, to] of renames) {
      if (isHostishKey(e.key) && next.trim().toLowerCase() === from) next = to;
      else next = next.replace(hostTokenRe(from), to);
    }
    if (next === e.value) continue;
    e.value = next;
    touched.push(e.key);
  }
  return touched;
}
