import "server-only";

import { posix } from "node:path";

import yaml from "../../yaml";
import { assertComposeWithinLimits } from "../compose-lint/document";
import {
  HOST_BIND,
  composeHostReach,
  composeUsesExternalMerge,
} from "../compose-lint/host-privileges";
import { NON_BIND_TYPES } from "../compose-lint/volumes";
import { stackSourceDir } from "../deploy-key";
import {
  deploImageMessage,
  nameBuiltImages,
  serviceDeploImage,
  sourceBuiltImage,
} from "../deplo-image";

type Rec = Record<string, unknown>;

export interface SourceComposeResult {
  // The stack as stored on the app: paths stay relative to the checkout.
  yaml: string;
  notes: string[];
}

const isRec = (v: unknown): v is Rec =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

// A remote context is fetched by BuildKit itself, so it names no path on the server.
const isRemoteRef = (v: string) =>
  /^(https?:\/\/|git@|ssh:\/\/|docker-image:\/\/|service:|oci-layout:\/\/)/i.test(
    v.trim(),
  );

function insideCheckout(path: string): boolean {
  const p = path.trim();
  if (!p || p.startsWith("/") || p.startsWith("~") || p.includes("$"))
    return false;
  const norm = posix.normalize(p);
  return norm !== ".." && !norm.startsWith("../");
}

function refuse(message: string): never {
  throw new Error(`docker-compose from your repository: ${message}`);
}

// Whoever can push to the repository writes this file, so nothing in it may reach the server itself.
export function prepareSourceCompose(
  raw: string,
  opts: { deployKey: string; tag: string },
): SourceComposeResult {
  try {
    assertComposeWithinLimits(raw);
  } catch (e) {
    refuse(e instanceof Error ? e.message : String(e));
  }
  let doc: Rec;
  try {
    doc = (yaml.load(raw) as Rec) ?? {};
  } catch (e) {
    refuse(`it is not valid YAML (${e instanceof Error ? e.message : e}).`);
  }
  if (!isRec(doc) || !isRec(doc.services) || !Object.keys(doc.services).length)
    refuse("it has no services to deploy.");
  // Each of these reads another file at start, past every check below (label_file can carry proxy routes).
  const merged = composeUsesExternalMerge(raw);
  if (merged)
    refuse(
      `\`${merged}\` reads another file when the stack starts, which Deplo does not follow. Put that content in this file.`,
    );

  // A local cache import or export is a path on the server: dropped, not refused.
  for (const svc of Object.values(doc.services as Rec))
    if (isRec(svc) && isRec(svc.build)) {
      delete svc.build.cache_from;
      delete svc.build.cache_to;
    }
  const reach = composeHostReach(
    yaml.dump(doc, { lineWidth: -1, noRefs: true }),
  );
  if (reach.length > 0)
    refuse(
      `it reaches outside its containers (${reach.join("; ")}). A compose file read from a repository never may: ` +
        (reach.includes(HOST_BIND)
          ? "use paths inside the repository (./data), or paste the file as a Docker Compose app."
          : "remove that, or paste the file as a Docker Compose app."),
    );

  const notes: string[] = [];
  const services = doc.services as Rec;
  const named = serviceDeploImage(services);
  if (named)
    refuse(
      deploImageMessage(
        named.image,
        named.claim,
        `service \`${named.service}\``,
      ),
    );
  for (const [name, svc] of Object.entries(services)) {
    if (!isRec(svc)) continue;
    if (dropTraefikLabels(svc))
      notes.push(
        `Service ${name}: its traefik labels are ignored; Deplo routes the app's domains itself.`,
      );
    const ext = svc.extends;
    if (isRec(ext) && ext.file != null)
      refuse(
        `service \`${name}\` extends another file, which Deplo does not follow.`,
      );
    if (svc.build != null) prepareBuild(name, svc);
    if (svc.ports != null) {
      const exposed = containerPorts(svc.ports);
      delete svc.ports;
      if (exposed.length > 0)
        svc.expose = [
          ...new Set([
            ...(Array.isArray(svc.expose) ? svc.expose : []),
            ...exposed,
          ]),
        ];
      notes.push(
        `Service ${name}: its published ports stay closed on the server; the app's domain is how the stack is reached.`,
      );
    }
    if (svc.env_file != null)
      svc.env_file = optionalEnvFiles(name, svc.env_file);
  }
  const built = nameBuiltImages(services, (service) =>
    sourceBuiltImage(opts.deployKey, service, opts.tag),
  );
  for (const { service, from, to } of built)
    if (from && from !== to)
      notes.push(
        `Service ${service}: built as ${to}, not ${from}, so its build can never stand in for an image another app pulls.`,
      );
  for (const key of ["secrets", "configs"]) {
    const top = doc[key];
    if (!isRec(top)) continue;
    for (const [name, def] of Object.entries(top))
      if (
        isRec(def) &&
        typeof def.file === "string" &&
        !insideCheckout(def.file)
      )
        refuse(
          `${key.slice(0, -1)} \`${name}\` reads a file outside the repository.`,
        );
  }
  refuseSwappableEnvFiles(services);
  const stored = yaml.dump(doc, { lineWidth: -1, noRefs: true });
  try {
    assertComposeWithinLimits(stored);
  } catch (e) {
    refuse(e instanceof Error ? e.message : String(e));
  }
  return { yaml: stored, notes };
}

// Whoever pushes to the repository must not write proxy routes: a host rule could claim another team's name.
function dropTraefikLabels(svc: Rec): boolean {
  const isTraefik = (k: string) =>
    k.trim().toLowerCase().startsWith("traefik.");
  const labels = svc.labels;
  if (Array.isArray(labels)) {
    const kept = labels.filter((l) => !isTraefik(String(l).split("=")[0]));
    svc.labels = kept;
    return kept.length !== labels.length;
  }
  if (isRec(labels)) {
    const keys = Object.keys(labels).filter(isTraefik);
    for (const k of keys) delete labels[k];
    return keys.length > 0;
  }
  return false;
}

// Folders of the checkout a service mounts writable, as "a/b" ("" for the whole checkout).
export function writableSourceBinds(
  services: Rec,
): { service: string; folder: string }[] {
  const out: { service: string; folder: string }[] = [];
  for (const [service, svc] of Object.entries(services)) {
    if (!isRec(svc) || !Array.isArray(svc.volumes)) continue;
    for (const v of svc.volumes) {
      const source = writableCheckoutBind(v);
      if (source !== null) out.push({ service, folder: checkoutRel(source) });
    }
  }
  return out;
}

// compose reads a short source starting with `.` as a path, and a long one as a path unless it names a volume.
function writableCheckoutBind(v: unknown): string | null {
  if (typeof v === "string") {
    const parts = v.split(":");
    const mode = parts.slice(2).join(":").split(",");
    // compose applies `ro` and `rw` in order, so `ro,rw` is writable.
    const readOnly = mode.lastIndexOf("ro") > mode.lastIndexOf("rw");
    return parts.length >= 2 && parts[0].trim().startsWith(".") && !readOnly
      ? parts[0]
      : null;
  }
  if (!isRec(v) || typeof v.source !== "string") return null;
  const source = v.source.trim();
  const bind =
    v.type == null ||
    !(typeof v.type === "string" && NON_BIND_TYPES.has(v.type.trim()));
  const readOnly = v.read_only === true || v.read_only === "true";
  return bind && source && !/^[/~]/.test(source) && !readOnly ? source : null;
}

const checkoutRel = (p: string) => {
  const n = posix.normalize(p.trim());
  return n === "." ? "" : n.replace(/^\.\//, "").replace(/\/+$/, "");
};

export interface SwappableEnvFile {
  service: string;
  file: string;
  folder: string;
  writer: string;
}

// compose reads env_file on the server at every start: one inside a folder a container can write could become a link.
export function swappableEnvFile(services: Rec): SwappableEnvFile | null {
  const binds = writableSourceBinds(services);
  for (const [name, svc] of Object.entries(services)) {
    if (!isRec(svc) || svc.env_file == null) continue;
    const entries = Array.isArray(svc.env_file) ? svc.env_file : [svc.env_file];
    for (const e of entries) {
      const file = checkoutRel(isRec(e) ? String(e.path ?? "") : String(e));
      const bind = binds.find(
        (b) =>
          b.folder === "" ||
          file === b.folder ||
          file.startsWith(`${b.folder}/`),
      );
      if (bind)
        return {
          service: name,
          file,
          folder: bind.folder,
          writer: bind.service,
        };
    }
  }
  return null;
}

function refuseSwappableEnvFiles(services: Rec): void {
  const s = swappableEnvFile(services);
  if (s)
    refuse(
      `service \`${s.service}\` reads env_file \`${s.file}\` from \`./${s.folder}\`, which service \`${s.writer}\` mounts writable, ` +
        "so a container could swap it for a link. Mount that folder read-only (:ro), or keep the env file outside it.",
    );
}

function prepareBuild(name: string, svc: Rec): void {
  const build: Rec = isRec(svc.build)
    ? svc.build
    : { context: String(svc.build) };
  const context = typeof build.context === "string" ? build.context : ".";
  if (!isRemoteRef(context) && !insideCheckout(context))
    refuse(
      `service \`${name}\` builds from \`${context}\`, outside the repository.`,
    );
  if (typeof build.dockerfile === "string" && !insideCheckout(build.dockerfile))
    refuse(`service \`${name}\` names a Dockerfile outside the repository.`);
  if (build.ssh != null)
    refuse(`service \`${name}\` forwards SSH keys into its build.`);
  if (
    String(build.network ?? "")
      .trim()
      .toLowerCase() === "host"
  )
    refuse(`service \`${name}\` builds on the server's own network.`);
  if (build.privileged != null || build.entitlements != null)
    refuse(`service \`${name}\` asks for a privileged build.`);
  for (const v of contextValues(build.additional_contexts))
    if (!isRemoteRef(v) && !insideCheckout(v))
      refuse(
        `service \`${name}\` adds a build context outside the repository.`,
      );
  svc.build = build;
}

// Compose takes a map or a `name=path` list.
function contextValues(raw: unknown): string[] {
  if (Array.isArray(raw))
    return raw.map((e) => String(e).split("=").slice(1).join("="));
  return isRec(raw) ? Object.values(raw).map(String) : [];
}

function containerPorts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const p of raw) {
    if (typeof p === "number") out.push(String(p));
    else if (typeof p === "string") {
      const target = p.split(":").pop()!.trim();
      if (/^\d+(-\d+)?(\/(tcp|udp))?$/.test(target)) out.push(target);
    } else if (isRec(p) && p.target != null) out.push(String(p.target));
  }
  return out;
}

// The repository rarely carries its .env (it is in .gitignore); Deplo's variables arrive on their own.
function optionalEnvFiles(name: string, raw: unknown): Rec[] {
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map((entry) => {
    const path = isRec(entry) ? String(entry.path ?? "") : String(entry);
    if (!insideCheckout(path))
      refuse(`service \`${name}\` reads an env_file outside the repository.`);
    return { ...(isRec(entry) ? entry : {}), path, required: false };
  });
}

// A compose file that only runs images (a dev database, an official image) deploys none of the repository's code.
export function composeBuildsFromSource(raw: string): boolean {
  let doc: Rec;
  try {
    doc = (yaml.load(raw) as Rec) ?? {};
  } catch {
    return true;
  }
  const services = isRec(doc.services) ? Object.values(doc.services) : [];
  return services.some((svc) => {
    if (!isRec(svc) || svc.build == null) return false;
    const context = isRec(svc.build) ? svc.build.context : svc.build;
    return typeof context !== "string" || !isRemoteRef(context);
  });
}

// Why Detect automatically passes over a compose file it found, or null when it deploys that file.
export function autoComposeSkip(path: string, content: string): string | null {
  if (!composeBuildsFromSource(content)) return composeOnlyRunsImages(path);
  try {
    prepareSourceCompose(content, { deployKey: "auto", tag: "auto" });
    return null;
  } catch (e) {
    const why = (e instanceof Error ? e.message : String(e))
      .replace(/^docker-compose from your repository: /, "")
      .split(". ")[0];
    return (
      `${path} can't be deployed from the repository (${why}), so Railpack builds the app instead. ` +
      "Pick Docker Compose in Settings -> Build & output to deploy that file and see why."
    );
  }
}

export const composeOnlyRunsImages = (path: string) =>
  `${path} builds nothing from this repository (it only runs images), so Railpack builds the app instead. ` +
  "Pick Docker Compose in Settings -> Build & output to deploy that file as it is.";

// The working copy the agent keeps for this app (the agent's <stack dir>/<slug>.src).
export function sourceComposeDir(deployKey: string, subdir: string): string {
  const rel = posix.normalize((subdir || "").replace(/^\.?\/+/, "") || ".");
  return rel === "."
    ? stackSourceDir(deployKey)
    : posix.join(stackSourceDir(deployKey), rel);
}

// At render, every path the stack reads resolves inside that working copy, whatever directory compose runs from.
export function anchorSourcePaths(stored: string, dir: string): string {
  const doc = (yaml.load(stored) as Rec) ?? {};
  const at = (p: string) => (isRemoteRef(p) ? p : posix.join(dir, p));
  for (const svc of Object.values(isRec(doc.services) ? doc.services : {})) {
    if (!isRec(svc)) continue;
    if (isRec(svc.build)) {
      const b = svc.build;
      b.context = at(typeof b.context === "string" ? b.context : ".");
      if (Array.isArray(b.additional_contexts))
        b.additional_contexts = b.additional_contexts.map((e) => {
          const [k, ...v] = String(e).split("=");
          return `${k}=${at(v.join("="))}`;
        });
      else if (isRec(b.additional_contexts))
        for (const [k, v] of Object.entries(b.additional_contexts))
          if (typeof v === "string") b.additional_contexts[k] = at(v);
    }
    if (Array.isArray(svc.env_file))
      svc.env_file = svc.env_file.map((e) =>
        isRec(e) && typeof e.path === "string" ? { ...e, path: at(e.path) } : e,
      );
  }
  for (const key of ["secrets", "configs"]) {
    const top = doc[key];
    if (!isRec(top)) continue;
    for (const def of Object.values(top))
      if (isRec(def) && typeof def.file === "string") def.file = at(def.file);
  }
  return yaml.dump(doc, { lineWidth: -1, noRefs: true });
}
