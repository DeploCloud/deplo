import "server-only";

import type { MountPropagation } from "../../types/container";
import { isUnnamedEntry } from "../../apps/unnamed-volumes";
import { mountOptions } from "../../apps/volume-model";
import { hostVolumeName, volumeKey } from "../../utils";
import { isReservedSharedName } from "../compose-lint/reserved-names";
import {
  NON_BIND_TYPES,
  isEscapingSource,
  isHostBindSource,
} from "../compose-lint/volumes";
import { composeServiceReplicas } from "../replicas";
import { userError } from "../../i18n/user-error";
import type { App, ComposeDoc, ComposeStackInput } from "./types";

type StackMount = {
  source: string;
  target: string;
  readOnly: boolean;
  propagation?: MountPropagation;
};

function containerPathOf(entry: unknown): string | null {
  if (typeof entry === "string") {
    const parts = entry.split(":");
    const target = parts.length > 1 ? parts[1] : parts[0];
    const t = target.trim().replace(/\/+$/, "");
    return t || null;
  }
  if (entry && typeof entry === "object") {
    const t = (entry as Record<string, unknown>).target;
    if (typeof t === "string") return t.trim().replace(/\/+$/, "") || null;
  }
  return null;
}

function mergeVolumes(svc: App, mounts: StackMount[]): void {
  if (mounts.length === 0) return;
  const existing: unknown[] = Array.isArray(svc.volumes)
    ? [...svc.volumes]
    : [];
  const declared = new Set(
    existing
      .filter((e) => !isUnnamedEntry(e))
      .map(containerPathOf)
      .filter((p): p is string => p !== null),
  );
  const added = mounts.filter(
    (m) => !declared.has(m.target.replace(/\/+$/, "")),
  );
  if (added.length === 0) return;
  // A Volume takes the place of an entry that named nothing there.
  const taken = new Set(added.map((m) => m.target.replace(/\/+$/, "")));
  svc.volumes = [
    ...existing.filter(
      (e) => !(isUnnamedEntry(e) && taken.has(containerPathOf(e) ?? "")),
    ),
    ...added.map((m) => `${m.source}:${m.target}${mountOptions(m)}`),
  ];
}

// Every path compose would resolve in the app's files comes out absolute: the server agent checks those for planted links.
function rewriteMountSource(source: string, filesDir: string): string {
  if (isEscapingSource(source)) return source;
  // `.env` is the file Deplo writes there; `.data` has always landed in `data`, where its data is.
  if (source === ".env" || source.startsWith(".."))
    return `${filesDir}/${source}`;
  const m = source.match(/^\.\/?(.*)$/);
  if (!m) return source;
  const rel = m[1].replace(/^\/+/, "").replace(/\/+$/, "");
  return rel ? `${filesDir}/${rel}` : filesDir;
}

// compose applies `ro` and `rw` in order, so `ro,rw` is writable: render only the winner, and every reader agrees.
export function keepWinningAccessMode(svc: App): void {
  if (!Array.isArray(svc.volumes)) return;
  svc.volumes = svc.volumes.map((v) => {
    if (typeof v !== "string") return v;
    const parts = v.split(":");
    if (parts.length < 3) return v;
    const opts = parts[2].split(",").map((o) => o.trim());
    const last = opts.findLast((o) => o === "ro" || o === "rw");
    parts[2] = [
      ...opts.filter((o) => o !== "ro" && o !== "rw"),
      ...(last ? [last] : []),
    ].join(",");
    return parts.join(":");
  });
}

export function rewriteAppVolumes(svc: App, filesDir: string): void {
  const vols = svc.volumes;
  if (!Array.isArray(vols)) return;
  svc.volumes = vols.map((v) => {
    if (typeof v === "string") {
      const idx = v.indexOf(":");
      if (idx <= 0) return v;
      const source = v.slice(0, idx);
      return `${rewriteMountSource(source, filesDir)}${v.slice(idx)}`;
    }
    if (v && typeof v === "object") {
      const rec = v as Record<string, unknown>;
      if (typeof rec.source === "string") {
        const { source } = rec;
        const bare =
          !NON_BIND_TYPES.has(String(rec.type).trim()) &&
          !/^\./.test(source) &&
          !isHostBindSource(source);
        rec.source = bare
          ? `${filesDir}/${source}`
          : rewriteMountSource(source, filesDir);
      }
    }
    return v;
  });
}

function defaultVolumeService(services: Record<string, App>): string {
  const names = Object.keys(services).filter((n) => !isReservedSharedName(n));
  const published = names.find((n) => {
    const ports = services[n]?.ports;
    return Array.isArray(ports) && ports.length > 0;
  });
  return published ?? names[0] ?? Object.keys(services)[0];
}

export function injectAppVolumes(
  doc: ComposeDoc,
  services: Record<string, App>,
  input: ComposeStackInput,
): void {
  const volumes = input.volumes ?? [];
  if (volumes.length === 0) return;

  const fallback = defaultVolumeService(services);
  const topLevel = (
    doc.volumes && typeof doc.volumes === "object" ? doc.volumes : {}
  ) as Record<string, unknown>;
  const takenKeys = new Set(Object.keys(topLevel));
  const byService = new Map<string, StackMount[]>();
  const declaredBySvc = new Map<string, Set<string>>();
  const declaredFor = (name: string): Set<string> => {
    let paths = declaredBySvc.get(name);
    if (!paths) {
      const vols = services[name].volumes;
      paths = new Set(
        (Array.isArray(vols) ? vols : [])
          .filter((e) => !isUnnamedEntry(e))
          .map(containerPathOf)
          .filter((p): p is string => p !== null),
      );
      declaredBySvc.set(name, paths);
    }
    return paths;
  };

  for (const v of volumes) {
    const svcName = (v.service ?? "").trim() || fallback;
    if (!svcName || !services[svcName]) {
      throw userError("deploy.volumes.serviceMissing", {
        volume: v.name || v.mountPath,
        service: svcName || "?",
      });
    }
    // The rule the YAML is held to: copies of a service cannot share a disk. A File is one per copy.
    if (v.type !== "app" && composeServiceReplicas(services[svcName]) > 1)
      throw userError("apps.replicas.keepsData");
    const declared = declaredFor(svcName);
    const targetPath = v.mountPath.replace(/\/+$/, "");
    if (declared.has(targetPath)) continue;
    declared.add(targetPath);
    let source: string;
    if (v.type === "host") {
      source = (v.hostPath ?? "").trim();
    } else if (v.type === "app") {
      if (!input.filesDir) {
        throw new Error(
          `Volume "${v.name || v.mountPath}" mounts a file from this app, which ` +
            `needs the app's files directory - internal error.`,
        );
      }
      source = `${input.filesDir}/${(v.projectPath ?? "").replace(/^\.\/+/, "")}`;
    } else {
      const name = volumeKey(input.deployKey, v.name);
      let key = name;
      for (let n = 2; takenKeys.has(key); n++) key = `${name}-${n}`;
      takenKeys.add(key);
      topLevel[key] = { name: hostVolumeName(input.deployKey, v.name) };
      source = key;
    }
    const list = byService.get(svcName) ?? [];
    list.push({
      source,
      target: v.mountPath,
      readOnly: Boolean(v.readOnly),
      ...(v.propagation ? { propagation: v.propagation } : {}),
    });
    byService.set(svcName, list);
  }

  for (const [service, mounts] of byService) {
    mergeVolumes(services[service], mounts);
  }
  if (Object.keys(topLevel).length > 0) doc.volumes = topLevel;
}
