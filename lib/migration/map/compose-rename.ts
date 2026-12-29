import { isMap, isScalar, isSeq, Scalar, type YAMLMap } from "../../yaml";

import { renameHostTokens } from "./env";
import { readComposeDoc, serviceLikeMaps, stringScalar } from "./compose-yaml";
import { activityText, type ActivityText } from "../../i18n/activity-text";

function rewriteEnvNode(node: unknown, renames: Map<string, string>): void {
  if (isMap(node)) {
    for (const item of node.items) {
      const value = item.value;
      if (!isScalar(value) || typeof value.value !== "string") continue;
      const e = {
        key: String((item.key as Scalar).value),
        value: value.value,
      };
      if (renameHostTokens([e], renames).length > 0) value.value = e.value;
    }
  } else if (isSeq(node)) {
    for (const item of node.items) {
      if (!isScalar(item) || typeof item.value !== "string") continue;
      const raw: string = item.value;
      const eq = raw.indexOf("=");
      if (eq < 0) continue;
      const e = { key: raw.slice(0, eq), value: raw.slice(eq + 1) };
      if (renameHostTokens([e], renames).length > 0)
        item.value = `${e.key}=${e.value}`;
    }
  }
}

export function renameClashingServices(
  source: string,
  taken: Set<string>,
  prefix: string | null,
  avoid: Set<string> = taken,
): { compose: string; renames: Map<string, string>; changes: ActivityText[] } {
  const renames = new Map<string, string>();
  const unchanged = { compose: source, renames, changes: [] as ActivityText[] };
  if (taken.size === 0) return unchanged;
  const doc = readComposeDoc(source);
  if (!doc) return unchanged;
  const root = doc.contents as YAMLMap;
  const services = root.get("services", true);
  if (!isMap(services)) return unchanged;

  const base =
    prefix === null
      ? null
      : prefix
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .replace(/^-+|-+$/g, "") || "app";
  const used = new Set(
    services.items.map((i) => String((i.key as Scalar).value).toLowerCase()),
  );
  const changes: ActivityText[] = [];
  const freeName = (name: string): string => {
    const stem = base === null ? name : `${base}-${name}`;
    let next = base === null ? `${stem}-2` : stem;
    for (
      let i = base === null ? 3 : 2;
      taken.has(next.toLowerCase()) ||
      avoid.has(next.toLowerCase()) ||
      used.has(next.toLowerCase());
      i++
    )
      next = `${stem}-${i}`;
    used.add(next.toLowerCase());
    return next;
  };

  for (const item of services.items) {
    const key = item.key as Scalar;
    const name = String(key.value);
    if (!taken.has(name.toLowerCase())) continue;
    const next = freeName(name);
    key.value = next;
    renames.set(name.toLowerCase(), next);
    changes.push(activityText("apps.serviceRenamed", { from: name, to: next }));
  }

  for (const { map: holder } of serviceLikeMaps(root)) {
    const host = stringScalar(holder, "hostname");
    if (!host) continue;
    const name = (host.value as string).trim();
    if (!taken.has(name.toLowerCase())) continue;
    const next = renames.get(name.toLowerCase()) ?? freeName(name);
    host.value = next;
    if (!renames.has(name.toLowerCase())) {
      renames.set(name.toLowerCase(), next);
      changes.push(
        activityText("apps.hostnameRenamed", { from: name, to: next }),
      );
    }
  }

  if (renames.size === 0) return unchanged;

  renameReferences(root, renames);
  return { compose: String(doc), renames, changes };
}

/** Gives a stack the names already chosen for it: lowercase name to new name. */
export function applyServiceRenames(
  source: string,
  renames: Map<string, string>,
): string {
  if (renames.size === 0) return source;
  const doc = readComposeDoc(source);
  const services = (doc?.contents as YAMLMap | undefined)?.get(
    "services",
    true,
  );
  if (!doc || !isMap(services)) return source;
  const root = doc.contents as YAMLMap;
  for (const item of services.items) {
    const key = item.key as Scalar;
    key.value = renames.get(String(key.value).toLowerCase()) ?? key.value;
  }
  for (const { map: holder } of serviceLikeMaps(root)) {
    const host = stringScalar(holder, "hostname");
    const to = host && renames.get((host.value as string).trim().toLowerCase());
    if (to) host.value = to;
  }
  renameReferences(root, renames);
  return String(doc);
}

function renameReferences(root: YAMLMap, renames: Map<string, string>): void {
  for (const { map: holder } of serviceLikeMaps(root)) {
    const dep = holder.get("depends_on", true);
    if (isSeq(dep))
      for (const item of dep.items) {
        if (!isScalar(item) || typeof item.value !== "string") continue;
        const to = renames.get(item.value.trim().toLowerCase());
        if (to) item.value = to;
      }
    else if (isMap(dep))
      for (const item of dep.items) {
        const key = item.key as Scalar;
        const to = renames.get(String(key.value).trim().toLowerCase());
        if (to) key.value = to;
      }

    const links = holder.get("links", true);
    if (isSeq(links))
      for (const item of links.items) {
        if (!isScalar(item) || typeof item.value !== "string") continue;
        const [named, alias] = item.value.split(":");
        const to = renames.get(named.trim().toLowerCase());
        if (to) item.value = alias ? `${to}:${alias}` : to;
      }

    const renamed = (name: string) => renames.get(name.trim().toLowerCase());
    for (const key of ["network_mode", "ipc", "pid"]) {
      const node = stringScalar(holder, key);
      const to =
        node && renamed(/^service:(.+)$/.exec(node.value as string)?.[1] ?? "");
      if (to) node.value = `service:${to}`;
    }
    const from = holder.get("volumes_from", true);
    if (isSeq(from))
      for (const item of from.items) {
        if (!isScalar(item) || typeof item.value !== "string") continue;
        const [named, ...mode] = item.value.split(":");
        const to = renamed(named);
        if (to) item.value = [to, ...mode].join(":");
      }
    const ext = holder.get("extends", true);
    const base =
      isMap(ext) && !ext.has("file")
        ? stringScalar(ext, "service")
        : stringScalar(holder, "extends");
    const to = base && renamed(base.value as string);
    if (to) base.value = to;

    rewriteEnvNode(holder.get("environment", true), renames);
  }
}
