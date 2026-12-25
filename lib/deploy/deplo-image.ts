import { brandName } from "../branding/current";

// `deplo/<key>:<deployment>` is where every Deplo build is tagged (deployImageRef); a name a user writes
// there would run, on a shared server, the image Deplo built for another app.
const DOCKER_HUB = new Set([
  "docker.io",
  "index.docker.io",
  "registry-1.docker.io",
  "registry.hub.docker.com",
]);

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** "deplo" when the image lands in deplo/ on Docker Hub, "unknown" when a variable fills the part that decides it. */
export function deploImageClaim(ref: string): "deplo" | "unknown" | null {
  const r = ref.trim().toLowerCase().split("@")[0];
  // Docker resolves a bare image ID prefix to whatever local image has it, a build of another app included.
  if (/^(sha256:)?[0-9a-f]{4,64}$/.test(r)) return "deplo";
  const parts = r.split("/");
  if (parts.length === 1) return /^[^:]*\$/.test(r) ? "unknown" : null;
  const head = parts[0];
  if (head.includes("$")) return "unknown";
  const isHost = head === "localhost" || /[.:]/.test(head);
  if (isHost && !DOCKER_HUB.has(head)) return null;
  const namespace = isHost ? parts[1] : head;
  if (isHost && parts.length === 2)
    return /^[^:]*\$/.test(namespace) ? "unknown" : null;
  if (namespace.includes("$")) return "unknown";
  return namespace === "deplo" ? "deplo" : null;
}

// `who` names what uses the image: "This app", "This database", or a compose service.
export function deploImageMessage(
  image: string,
  claim: "deplo" | "unknown",
  who = "This app",
  brand = brandName(),
): string {
  if (claim === "unknown")
    return (
      `${who} takes its image name from a variable, so ${brand} cannot tell whether it is one of the ` +
      `images ${brand} builds for apps (under \`deplo/\`). Write the image name out; a variable in the tag is fine.`
    );
  return (
    `${who} uses \`${image}\`, a name under \`deplo/\`, where ${brand} keeps the images it builds for ` +
    `apps on this server. Use an image from a registry, or let ${brand} build this one from its source.`
  );
}

function imageSafe(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[^a-z0-9]+/, "") || "service"
  );
}

// compose resolves `extends` itself, so a service extending one that builds builds too.
function buildsImage(services: Rec, name: string, seen: Set<string>): boolean {
  const svc = Object.hasOwn(services, name) ? services[name] : null;
  if (!isRec(svc) || seen.has(name)) return false;
  if (svc.build != null) return true;
  seen.add(name);
  const ext = svc.extends;
  if (isRec(ext) && ext.file != null) return true;
  const base = typeof ext === "string" ? ext : isRec(ext) ? ext.service : null;
  return typeof base === "string" && buildsImage(services, base, seen);
}

/** The services a stack builds, and the image names those builds were written to take. */
export function stackBuilds(services: Rec): {
  services: Set<string>;
  images: Set<string>;
} {
  const built = new Set<string>();
  const images = new Set<string>();
  for (const [name, svc] of Object.entries(services)) {
    if (!buildsImage(services, name, new Set())) continue;
    built.add(name);
    if (isRec(svc) && typeof svc.image === "string" && svc.image.trim())
      images.add(svc.image.trim());
  }
  return { services: built, images };
}

// An image volume and a build's `docker-image://` context read an image as surely as `image:` runs it.
function imageRefsBesideImage(svc: Rec): string[] {
  const out: string[] = [];
  if (Array.isArray(svc.volumes))
    for (const v of svc.volumes)
      if (
        isRec(v) &&
        typeof v.source === "string" &&
        (v.type === "image" ||
          (typeof v.type === "string" && v.type.includes("$")))
      )
        out.push(v.source);
  const ac = isRec(svc.build) ? svc.build.additional_contexts : null;
  const contexts = isRec(ac)
    ? Object.values(ac)
    : Array.isArray(ac)
      ? ac.map((e) => String(e).split("=").slice(1).join("="))
      : [];
  for (const c of contexts)
    if (typeof c === "string" && /^docker-image:\/\//i.test(c.trim()))
      out.push(c.trim().slice("docker-image://".length));
  return out;
}

/** The first service that runs an image in deplo/, or might; a build and whatever runs its image are renamed instead. */
export function serviceDeploImage(
  services: Record<string, unknown>,
): { service: string; image: string; claim: "deplo" | "unknown" } | null {
  const built = stackBuilds(services);
  for (const [service, svc] of Object.entries(services)) {
    if (!isRec(svc)) continue;
    for (const ref of imageRefsBesideImage(svc)) {
      const claim = deploImageClaim(ref);
      if (claim) return { service, image: ref, claim };
    }
    if (built.services.has(service)) continue;
    const image = typeof svc.image === "string" ? svc.image : "";
    const claim = image ? deploImageClaim(image) : null;
    if (!claim || built.images.has(image.trim())) continue;
    return { service, image, claim };
  }
  return null;
}

/**
 * Every image a stack builds takes `nameFor`'s name, and a service that ran a build's old name follows it.
 * `build.tags` goes too: a build may tag no name but Deplo's.
 */
export function nameBuiltImages(
  services: Record<string, unknown>,
  nameFor: (service: string, image: string) => string,
): { service: string; from: string; to: string }[] {
  const built = stackBuilds(services);
  const renamed = new Map<string, string>();
  const out: { service: string; from: string; to: string }[] = [];
  for (const service of built.services) {
    const svc = services[service] as Rec;
    const from = typeof svc.image === "string" ? svc.image.trim() : "";
    const to = nameFor(service, from);
    if (from) renamed.set(from, to);
    svc.image = to;
    if (isRec(svc.build)) delete svc.build.tags;
    out.push({ service, from, to });
  }
  for (const [service, svc] of Object.entries(services)) {
    if (built.services.has(service) || !isRec(svc)) continue;
    const from = typeof svc.image === "string" ? svc.image.trim() : "";
    const to = renamed.get(from);
    if (!to) continue;
    svc.image = to;
    out.push({ service, from, to });
  }
  return out;
}

// No slug or service name holds a `/`, so no other App's build, nor any other Deplo image, has this name.
export function builtServiceImage(
  deployKey: string,
  service: string,
  written = "",
): string {
  const name = `deplo/${deployKey}/${imageSafe(service)}`;
  // The tag written stays, so a new one still builds anew.
  const ref = written.split("@")[0];
  const at = ref.indexOf(":", ref.lastIndexOf("/") + 1);
  return at > 0 && !ref.slice(0, at).includes("$")
    ? `${name}:${ref.slice(at + 1)}`
    : name;
}

// A stack read from the repository builds under a release tag Deplo picks, so its name stays as it is.
export function sourceBuiltImage(
  deployKey: string,
  service: string,
  tag: string,
): string {
  return `deplo/${deployKey}-${imageSafe(service)}:${tag}`;
}

export function isSourceBuiltImage(
  image: string,
  deployKey: string,
  service: string,
): boolean {
  const prefix = `deplo/${deployKey}-${imageSafe(service)}:`;
  // A release tag is plain [a-z0-9]; a single-image build's `dpl_` tag never matches.
  return (
    image.startsWith(prefix) && /^[a-z0-9]+$/.test(image.slice(prefix.length))
  );
}
