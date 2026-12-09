import type { createTranslator } from "next-intl";

import type { Messages } from "../i18n/catalog";
import { hostVolumeName } from "../utils";
import {
  MOUNT_PROPAGATIONS,
  type MountPropagation,
  type VolumeMount,
} from "../types/container";

export type VolumeKind = NonNullable<VolumeMount["type"]>;

export const VOLUME_KIND_ORDER: VolumeKind[] = ["named", "app", "host"];

// app.volumes, from useTranslations or getTranslations.
export type VolumeWords = ReturnType<
  typeof createTranslator<Messages, "app.volumes">
>;

export interface VolumeKindMeta {
  kind: VolumeKind;
  label: string;
  summary: string;
  examples: string;
  tooltip: string;
  sourceLabel: string;
  sourcePlaceholder: string;
  sourceTooltip: string;
  needsPermission: boolean;
  chip: "secondary" | "outline" | "warning";
  targetLabel: string | null;
}

// What each kind is, without its copy: that lives in app.volumes.kinds.
export const VOLUME_KINDS = {
  named: {
    kind: "named",
    sourcePlaceholder: "uploads",
    needsPermission: false,
    chip: "secondary",
  },
  app: {
    kind: "app",
    sourcePlaceholder: "config.toml",
    needsPermission: false,
    chip: "outline",
  },
  host: {
    kind: "host",
    sourcePlaceholder: "/srv/media",
    needsPermission: true,
    chip: "warning",
  },
} as const;

export function volumeKinds(
  t: VolumeWords,
): Record<VolumeKind, VolumeKindMeta> {
  const meta = (kind: VolumeKind): VolumeKindMeta => ({
    label: t(`kinds.${kind}.label`),
    summary: t(`kinds.${kind}.summary`),
    examples: t(`kinds.${kind}.examples`),
    tooltip: t(`kinds.${kind}.tooltip`),
    sourceLabel: t(`kinds.${kind}.sourceLabel`),
    sourceTooltip: t(`kinds.${kind}.sourceTooltip`),
    ...VOLUME_KINDS[kind],
    targetLabel: kind === "named" ? t("kinds.named.targetLabel") : null,
  });
  return { named: meta("named"), app: meta("app"), host: meta("host") };
}

export function switchKind(v: VolumeMount, kind: VolumeKind): VolumeMount {
  if (kind === kindOf(v)) return v;
  return { ...v, type: kind };
}

export function containerWorkdir(
  source: string,
  rootDirectory: string | null | undefined,
): string | null {
  if (source === "docker-image" || source === "compose") return null;
  const root = (rootDirectory || ".")
    .replace(/^\.?\/+/, "")
    .replace(/\/+$/, "");
  return !root || root === "." ? "/app" : `/app/${root}`;
}

export function kindOf(v: Pick<VolumeMount, "type">): VolumeKind {
  return v.type ?? "named";
}

export function metaOf(
  v: Pick<VolumeMount, "type">,
  t: VolumeWords,
): VolumeKindMeta {
  return volumeKinds(t)[kindOf(v)];
}

export const RESERVED_MOUNT_PREFIXES = [
  "/proc",
  "/sys",
  "/dev",
  "/etc",
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib64",
  "/var/run",
];

// Only a Volume takes the whole prefix: it is the one kind with no grant, and an empty
// disk over /etc hides the image's own files. A File or a Bind may sit inside one.
export function reservedMountPath(
  mountPath: string,
  kind: VolumeKind,
): boolean {
  return RESERVED_MOUNT_PREFIXES.some((r) =>
    kind === "named"
      ? mountPath === r || mountPath.startsWith(r + "/")
      : mountPath === r,
  );
}

export const VOLUME_NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
export const VOLUME_NAME_MAX = 40;

export function mountOptions(m: {
  readOnly?: boolean | null;
  propagation?: MountPropagation | null;
}): string {
  const opts = [m.readOnly ? "ro" : "", m.propagation ?? ""].filter(Boolean);
  return opts.length ? `:${opts.join(",")}` : "";
}

export function parseMountPropagation(
  opts: string[],
): MountPropagation | undefined {
  return MOUNT_PROPAGATIONS.find((p) => opts.includes(p));
}

export function normalizeFilesPath(path: string | null | undefined): string {
  return (path ?? "")
    .trim()
    .replace(/^\.\/+/, "")
    .replace(/\/+$/, "");
}

function lastSegment(path: string): string {
  const segments = (path ?? "").trim().replace(/\/+$/, "").split("/");
  const last = segments[segments.length - 1] ?? "";
  return last === "." || last === ".." ? "" : last;
}

export function filesPathFromMountPath(mountPath: string): string {
  return lastSegment(mountPath);
}

export function derivedMountPath(
  v: VolumeMount,
  workdir: string | null | undefined,
): string {
  if (!workdir) return "";
  const kind = kindOf(v);
  const rel =
    kind === "app"
      ? normalizeFilesPath(v.projectPath)
      : kind === "host"
        ? lastSegment((v.hostPath ?? "").trim())
        : (v.name ?? "").trim();
  if (!rel) return "";
  return `${workdir.replace(/\/+$/, "")}/${rel.replace(/^\/+/, "")}`;
}

export function effectiveMountPath(
  v: VolumeMount,
  workdir?: string | null,
): string {
  return (
    (v.mountPath ?? "").trim().replace(/\/+$/, "") ||
    derivedMountPath(v, workdir)
  );
}

export function deriveVolumeName(mountPath: string): string {
  const s = mountPath
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "data";
}

export interface VolumeProblem {
  field: "source" | "mountPath";
  message: string;
}

export function volumeProblem(
  v: VolumeMount,
  t: VolumeWords,
  workdir?: string | null,
): VolumeProblem | null {
  const kind = kindOf(v);
  const source = (message: string): VolumeProblem => ({
    field: "source",
    message,
  });
  const mount = (message: string): VolumeProblem => ({
    field: "mountPath",
    message,
  });

  if (kind === "host") {
    const hostPath = (v.hostPath ?? "").trim().replace(/\/+$/, "");
    if (!hostPath) return source(t("problem.hostPathMissing"));
    if (!hostPath.startsWith("/") || hostPath.length < 2)
      return source(t("problem.hostPathRelative"));
    if (/[\s:]/.test(hostPath)) return source(t("problem.hostPathChars"));
    if (hostPath.split("/").includes("..")) return source(t("problem.dotDot"));
  } else if (kind === "app") {
    const p = normalizeFilesPath(v.projectPath);
    if (!p) return source(t("problem.filePathMissing"));
    if (p.startsWith("/")) return source(t("problem.filePathAbsolute"));
    if (/[\s:]/.test(p)) return source(t("problem.pathChars"));
    if (p.split("/").includes("..")) return source(t("problem.dotDot"));
  } else {
    const name = (v.name ?? "").trim().toLowerCase();
    if (name && !VOLUME_NAME_RE.test(name))
      return source(t("problem.nameChars"));
    if (name.length > VOLUME_NAME_MAX)
      return source(t("problem.nameLength", { max: VOLUME_NAME_MAX + 1 }));
  }

  const mountPath = effectiveMountPath(v, workdir);
  if (!mountPath) {
    if (kind === "named" && workdir) return source(t("problem.nameMissing"));
    return mount(t("problem.mountPathMissing"));
  }
  if (!mountPath.startsWith("/") || mountPath.length < 2)
    return mount(t("problem.mountPathRelative"));
  if (/[\s:]/.test(mountPath)) return mount(t("problem.mountPathChars"));
  if (mountPath.split("/").includes("..")) return mount(t("problem.dotDot"));
  if (reservedMountPath(mountPath, kind))
    return mount(t("problem.reserved", { path: mountPath }));

  return null;
}

export function volumeSetProblem(
  volumes: VolumeMount[],
  t: VolumeWords,
  workdir?: string | null,
): string | null {
  const paths = new Set<string>();
  const names = new Set<string>();
  for (const v of volumes) {
    const path = effectiveMountPath(v, workdir);
    if (path) {
      const key = JSON.stringify([(v.service ?? "").trim(), path]);
      if (paths.has(key)) return t("problem.samePath", { path });
      paths.add(key);
    }
    if (kindOf(v) === "named") {
      const name = (
        (v.name ?? "").trim() || deriveVolumeName(path)
      ).toLowerCase();
      if (name) {
        if (names.has(name)) return t("problem.sameName", { name });
        names.add(name);
      }
    }
  }
  return null;
}

export function namedVolumeTarget(
  v: VolumeMount,
  slug: string,
  workdir?: string | null,
): string | null {
  if (kindOf(v) !== "named") return null;
  const path = effectiveMountPath(v, workdir);
  const name = (v.name ?? "").trim() || (path ? deriveVolumeName(path) : "");
  return name ? hostVolumeName(slug, name.toLowerCase()) : null;
}

export function volumeReadout(
  v: VolumeMount,
  slug: string,
  t: VolumeWords,
  workdir?: string | null,
): string {
  const kind = kindOf(v);
  const at = effectiveMountPath(v, workdir);
  const ro = v.readOnly ? ` ${t("readout.readOnly")}` : "";
  if (kind === "host") {
    const from = (v.hostPath ?? "").trim();
    if (!from || !at) return t("readout.hostEmpty");
    const follows =
      v.propagation === "rslave"
        ? ` ${t("readout.follows")}`
        : v.propagation === "rshared"
          ? ` ${t("readout.followsBoth")}`
          : "";
    const stillWritable =
      v.propagation && v.readOnly ? ` ${t("readout.stillWritable")}` : "";
    return `${t("readout.host", { from, at })}${ro}${follows}${stillWritable}`;
  }
  if (kind === "app") {
    const from = normalizeFilesPath(v.projectPath);
    if (!from || !at) return t("readout.fileEmpty");
    return `${t("readout.file", { from, at })}${ro}`;
  }
  if (!at) return t("readout.namedEmpty");
  const name = ((v.name ?? "").trim() || deriveVolumeName(at)).toLowerCase();
  return `${t("readout.named", { at, volume: hostVolumeName(slug, name) })}${ro}`;
}
