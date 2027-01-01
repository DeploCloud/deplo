import {
  deploImageClaim,
  deploImageMessage,
  type stackBuilds,
} from "../deplo-image";
import type { LintDiagnostic } from "./diagnostics";
import { interpolates } from "./document";
import { isValidPortMapping, unboundDnsPort } from "./host-ports";
import { hostPrivilegeKeys } from "./host-privileges";
import { extendedServices, serviceReservedClaim } from "./networks";
import {
  ignoredTraefikKeys,
  ignoredTraefikMessage,
  shownTraefikKeys,
} from "./traefik-labels";
import {
  isEscapingSource,
  isFilesConventionSource,
  isHostBindSource,
  volumeSource,
} from "./volumes";
import { lineOfServiceField } from "./yaml-lines";

const VALID_RESTART = new Set(["no", "always", "on-failure", "unless-stopped"]);

/** One service of the file, and where its findings go. */
interface LintedService {
  name: string;
  svc: Record<string, unknown>;
  services: Record<string, unknown>;
  svcLine: number;
  lines: string[];
  brand: string;
  diags: LintDiagnostic[];
}

/** What the whole stack says about its services, read once. */
interface StackFacts {
  shared: Set<string>;
  builds: ReturnType<typeof stackBuilds>;
}

export function lintService(s: LintedService, stack: StackFacts): void {
  checkNames(s, stack.shared);
  checkImage(s, stack.builds);
  checkPorts(s);
  checkShapes(s);
  checkDependsOn(s);
  checkVolumes(s);
  checkRestartAndName(s);
  checkNetworkMode(s);
  checkHostPrivileges(s);
}

function checkNames(
  { name, svc, svcLine, lines, brand, diags }: LintedService,
  shared: Set<string>,
): void {
  const reservedClaim = serviceReservedClaim(name, svc);
  if (reservedClaim) {
    diags.push({
      severity: "warning",
      rule: "reserved-service-name",
      params: { claim: reservedClaim },
      message: `\`${reservedClaim}\` is a name ${brand}'s own infrastructure uses. This service cannot be given a domain under it - rename it if it needs one.`,
      line: svcLine,
    });
  }

  if (droppedAliases(svc, shared).length > 0) {
    diags.push({
      severity: "warning",
      rule: "network-aliases-dropped",
      params: { name },
      message: `\`${name}\` sets network aliases. ${brand} removes them - other services reach it by its service name.`,
      line: lineOfServiceField(lines, svcLine, "networks"),
    });
  }
}

// Only on the networks Deplo owns: a stack's own keep theirs.
function droppedAliases(
  svc: Record<string, unknown>,
  shared: Set<string>,
): string[] {
  const nets = svc.networks;
  if (!nets || typeof nets !== "object" || Array.isArray(nets)) return [];
  const out: string[] = [];
  for (const [key, entry] of Object.entries(nets as Record<string, unknown>)) {
    if (!shared.has(key)) continue;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const aliases = (entry as { aliases?: unknown }).aliases;
    if (Array.isArray(aliases)) out.push(...aliases.map(String));
  }
  return out;
}

function checkImage(
  { name, svc, services, svcLine, lines, brand, diags }: LintedService,
  builds: StackFacts["builds"],
): void {
  const hasImage = typeof svc.image === "string" && svc.image.trim() !== "";
  const hasBuild =
    typeof svc.build === "string" ||
    (svc.build !== null && typeof svc.build === "object");
  const all = services as Record<string, Record<string, unknown>>;
  const inherits = extendedServices(all, name).some(
    (base) => all[base].image != null || all[base].build != null,
  );
  if (!hasImage && !hasBuild && !inherits) {
    diags.push({
      severity: "error",
      rule: "no-image-or-build",
      params: { name },
      message: `Service \`${name}\` has neither \`image:\` nor \`build:\`. It cannot start.`,
      line: svcLine,
    });
  }

  if (hasImage) {
    const image = (svc.image as string).trim();
    // A build, and whatever runs its image, is renamed at deploy.
    const ownBuild = builds.services.has(name) || builds.images.has(image);
    const claim = ownBuild ? null : deploImageClaim(image);
    if (claim)
      diags.push({
        severity: "error",
        rule: "deplo-image",
        params: { claim, image, service: name },
        message: deploImageMessage(image, claim, `Service \`${name}\``, brand),
        line: lineOfServiceField(lines, svcLine, "image"),
      });
    if (!hasExplicitTagOrDigest(image)) {
      diags.push({
        severity: "warning",
        rule: "image-untagged",
        params: { name },
        message: `\`${name}\` pins no image tag, so it defaults to \`:latest\` - non-reproducible. Pin a version.`,
        line: lineOfServiceField(lines, svcLine, "image"),
      });
    }
  }
}

function checkPorts({ name, svc, svcLine, lines, diags }: LintedService): void {
  if ("ports" in svc) {
    const ports = svc.ports;
    const portsLine = lineOfServiceField(lines, svcLine, "ports");
    if (!Array.isArray(ports)) {
      diags.push({
        severity: "error",
        rule: "ports-not-list",
        params: { name },
        message: `\`${name}.ports\` must be a list, e.g.\n  ports:\n    - "8080:80"`,
        line: portsLine,
      });
    } else {
      for (const p of ports) {
        if (!isValidPortMapping(p)) {
          diags.push({
            severity: "warning",
            rule: "port-mapping",
            params: { name, port: stringifyPort(p) },
            message: `\`${name}.ports\` entry \`${stringifyPort(p)}\` is not a valid port mapping (expected "HOST:CONTAINER" or a number).`,
            line: portsLine,
          });
        } else if (unboundDnsPort(p)) {
          diags.push({
            severity: "warning",
            rule: "dns-port-unbound",
            params: { name },
            message: `\`${name}.ports\` publishes 53 on every address, which takes over this machine's own DNS and stops other apps resolving anything. Bind it to the public address: "203.0.113.10:53:53/udp".`,
            line: portsLine,
          });
        }
      }
    }
  }
}

function checkShapes({
  name,
  svc,
  svcLine,
  lines,
  diags,
}: LintedService): void {
  checkListOrMap(svc, "environment", name, svcLine, lines, diags);
  checkList(svc, "volumes", name, svcLine, lines, diags);
  checkListOrMap(svc, "networks", name, svcLine, lines, diags);
  checkListOrMap(svc, "labels", name, svcLine, lines, diags);
  const ignoredTraefik = ignoredTraefikKeys(svc.labels);
  if (ignoredTraefik.length > 0) {
    diags.push({
      severity: "warning",
      rule: "traefik-label-ignored",
      params: {
        name,
        labels: shownTraefikKeys(ignoredTraefik),
        more: Math.max(0, ignoredTraefik.length - 4),
      },
      message: ignoredTraefikMessage(name, ignoredTraefik),
      line: lineOfServiceField(lines, svcLine, "labels"),
    });
  }
}

function checkDependsOn({
  name,
  svc,
  services,
  svcLine,
  lines,
  diags,
}: LintedService): void {
  if ("depends_on" in svc && svc.depends_on != null) {
    const dep = svc.depends_on;
    const depLine = lineOfServiceField(lines, svcLine, "depends_on");
    let targets: string[] = [];
    if (Array.isArray(dep)) targets = dep.map(String);
    else if (typeof dep === "object") targets = Object.keys(dep as object);
    else {
      diags.push({
        severity: "warning",
        rule: "depends-on-shape",
        params: { name },
        message: `\`${name}.depends_on\` must be a list of service names or a mapping.`,
        line: depLine,
      });
    }
    const known = new Set(Object.keys(services));
    for (const dst of targets) {
      if (!known.has(dst)) {
        diags.push({
          severity: "warning",
          rule: "depends-on-unknown",
          params: { name, dependency: dst },
          message: `\`${name}\` depends on \`${dst}\`, which isn't a defined service.`,
          line: depLine,
        });
      }
    }
  }
}

function checkVolumes({
  name,
  svc,
  svcLine,
  lines,
  brand,
  diags,
}: LintedService): void {
  if (Array.isArray(svc.volumes)) {
    const volLine = lineOfServiceField(lines, svcLine, "volumes");
    for (const v of svc.volumes) {
      const src = volumeSource(v);
      if (!src) continue;
      if (interpolates(src)) {
        diags.push({
          severity: "warning",
          rule: "bind-mount-interpolated",
          params: { name, source: src },
          message: `\`${name}\` mounts \`${src}\`, whose path is filled in from a variable at \`compose up\`. ${brand} can't tell where that points, so it counts as a server folder and needs the "Bind server folders" permission. Write the path here instead.`,
          line: volLine,
        });
      } else if (isFilesConventionSource(src)) {
        diags.push({
          severity: "info",
          rule: "bind-mount-files-note",
          params: { name, source: src },
          message: `\`${name}\` mounts \`${src}\` - ${brand} redirects it to this app's own files folder at deploy time, and creates it there if it is missing: as a file when the name looks like one (config.yml), else as a folder.`,
          line: volLine,
        });
      } else if (isEscapingSource(src)) {
        diags.push({
          severity: "warning",
          rule: "bind-mount-escapes-sandbox",
          params: { name, source: src },
          message: `\`${name}\` mounts \`${src}\`, which uses \`..\` to climb out of this app's files folder. This counts as a server folder and needs the "Bind server folders" permission. Use a \`./\`-relative path to stay inside the app.`,
          line: volLine,
        });
      } else if (isHostBindSource(src)) {
        diags.push({
          severity: "warning",
          rule: "bind-mount-absolute",
          params: { name, source: src },
          message: `\`${name}\` mounts the server path \`${src}\` - it must exist on the server this app runs on and isn't isolated per app. Prefer a Volume (storage ${brand} creates and keeps).`,
          line: volLine,
        });
      }
    }
  }
}

function checkRestartAndName({
  name,
  svc,
  svcLine,
  lines,
  brand,
  diags,
}: LintedService): void {
  if ("restart" in svc) {
    const r = svc.restart;
    if (
      typeof r === "string" &&
      !VALID_RESTART.has(r) &&
      !r.startsWith("on-failure")
    ) {
      diags.push({
        severity: "warning",
        rule: "restart-value",
        params: { name, value: r },
        message: `\`${name}.restart\` = \`${r}\` is not a valid policy (no, always, on-failure, unless-stopped).`,
        line: lineOfServiceField(lines, svcLine, "restart"),
      });
    }
  }

  if ("container_name" in svc) {
    diags.push({
      severity: "info",
      rule: "container-name-stripped",
      params: { name },
      message: `${brand} strips \`container_name\` (it would collide between services); \`${name}\` will use Compose's generated name.`,
      line: lineOfServiceField(lines, svcLine, "container_name"),
    });
  }
}

function checkNetworkMode({
  name,
  svc,
  svcLine,
  lines,
  brand,
  diags,
}: LintedService): void {
  if (typeof svc.network_mode === "string" && svc.network_mode.trim()) {
    const mode = svc.network_mode.trim();
    diags.push({
      severity: "warning",
      rule: "network-mode-host",
      params: { name, mode },
      message:
        `\`${name}\` uses \`network_mode: ${mode}\`, which keeps it off its ` +
        `environment's network and out of Traefik's reach. A domain pointed at ` +
        `it won't work - route a service that has its own network instead.`,
      line: lineOfServiceField(lines, svcLine, "network_mode"),
    });
  }

  if ("network_mode" in svc && "networks" in svc && svc.networks != null) {
    diags.push({
      severity: "warning",
      rule: "network-mode-conflict",
      params: { name },
      message: `\`${name}\` sets both \`network_mode\` and \`networks\` - Compose forbids combining them, and ${brand} needs \`networks\` to attach the stack's own network.`,
      line: lineOfServiceField(lines, svcLine, "network_mode"),
    });
  }
}

function checkHostPrivileges({
  name,
  svc,
  svcLine,
  lines,
  diags,
}: LintedService): void {
  for (const key of hostPrivilegeKeys(svc)) {
    diags.push({
      severity: "warning",
      rule: "host-privileges",
      params: { name, key },
      message: `\`${name}\` sets \`${key}\`, which takes the container out of its isolation and gives it access to the server itself. This needs the "Bind server folders" permission.`,
      line: lineOfServiceField(lines, svcLine, key),
    });
  }
}

function checkList(
  svc: Record<string, unknown>,
  key: string,
  name: string,
  svcLine: number,
  lines: string[],
  diags: LintDiagnostic[],
): void {
  if (key in svc && svc[key] != null && !Array.isArray(svc[key])) {
    diags.push({
      severity: "error",
      rule: `${key}-not-list`,
      params: { name },
      message: `\`${name}.${key}\` must be a list.`,
      line: lineOfServiceField(lines, svcLine, key),
    });
  }
}

function checkListOrMap(
  svc: Record<string, unknown>,
  key: string,
  name: string,
  svcLine: number,
  lines: string[],
  diags: LintDiagnostic[],
): void {
  if (key in svc && svc[key] != null) {
    const v = svc[key];
    const ok = Array.isArray(v) || (typeof v === "object" && !Array.isArray(v));
    if (!ok) {
      diags.push({
        severity: "error",
        rule: `${key}-shape`,
        params: { name },
        message: `\`${name}.${key}\` must be a list (\`- ${key === "networks" ? "my-network" : "KEY=value"}\`) or a mapping.`,
        line: lineOfServiceField(lines, svcLine, key),
      });
    }
  }
}

function hasExplicitTagOrDigest(image: string): boolean {
  if (image.includes("@")) return true;
  const lastSlash = image.lastIndexOf("/");
  const lastComponent = lastSlash === -1 ? image : image.slice(lastSlash + 1);
  return lastComponent.includes(":");
}

function stringifyPort(p: unknown): string {
  if (typeof p === "string" || typeof p === "number") return String(p);
  return JSON.stringify(p);
}
