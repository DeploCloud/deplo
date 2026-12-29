import { interpolates, servicesOf } from "./compose-lint/document";
import { labelEntries } from "./compose-lint/traefik-labels";
import { userError } from "../i18n/user-error";
import { stackName } from "./deploy-key";

export type TraefikLabel = { key: string; value: string };

export function validateTraefikLabels(labels: TraefikLabel[]): TraefikLabel[] {
  if (labels.length > 256) throw userError("deploy.traefikLabels.tooMany");
  const seen = new Set<string>();
  let bytes = 0;
  return labels.map(({ key, value }) => {
    key = key.trim();
    if (
      !/^traefik\.(?:enable|(?:http|tcp|udp|docker|swarm)\.[^\s=$\u0000-\u001f]+)$/i.test(
        key,
      )
    )
      throw userError("deploy.traefikLabels.invalid", { key });
    if (seen.has(key.toLowerCase()))
      throw userError("deploy.traefikLabels.duplicate", { key });
    seen.add(key.toLowerCase());
    bytes += new TextEncoder().encode(key + value).length;
    if (bytes > 65_536 || /[\u0000\r\n]/.test(value))
      throw userError("deploy.traefikLabels.tooLarge");
    if (interpolates(value))
      throw userError("deploy.traefikLabels.interpolated");
    return { key, value };
  });
}

const DEPLO_PIECE =
  /^traefik\.(?:http|tcp|udp)\.(?:routers|services)\.(deplo-[^.]*)/i;

/**
 * Deplo's own routers and services are named after an App, and the visits log reads whose a visit is from that name:
 * a label names only its own App's. `generated` are the labels Deplo wrote; without them (a save) a stack's are let by.
 */
export function assertOwnRouters(
  labels: TraefikLabel[],
  slug: string | null,
  generated?: string[],
): void {
  const written = generated?.map((l) => DEPLO_PIECE.exec(l)?.[1].toLowerCase());
  const own = slug && stackName(slug);
  for (const { key } of labels) {
    const name = DEPLO_PIECE.exec(key.trim())?.[1].toLowerCase();
    if (!name) continue;
    if (own && (name === own || name.startsWith(`${own}__`))) continue;
    if (written ? written.includes(name) : own && name.startsWith(`${own}-`))
      continue;
    throw userError("deploy.traefikLabels.anotherApps", { name });
  }
}

export function traefikLabelsFrom(labels: unknown): TraefikLabel[] {
  return labelEntries(labels)
    .filter(([key]) => key.trim().toLowerCase().startsWith("traefik."))
    .map(([key, value]) => {
      if (value === undefined)
        throw userError("deploy.traefikLabels.valueMissing", { key });
      return { key, value };
    });
}

export function composeTraefikLabels(
  compose: string | null | undefined,
): Map<string, TraefikLabel[]> {
  const result = new Map<string, TraefikLabel[]>();
  for (const [name, service] of Object.entries(
    servicesOf(compose ?? null) ?? {},
  )) {
    if (!service || typeof service !== "object") continue;
    const labels = traefikLabelsFrom((service as { labels?: unknown }).labels);
    if (labels.length) result.set(name, labels);
  }
  return result;
}

function hasCompleteCustomRouting(
  labels: TraefikLabel[],
  generatedKeys: Set<string>,
): boolean {
  const values = new Map(
    labels.map(({ key, value }) => [key.toLowerCase(), value]),
  );
  const routers = [...values.keys()].filter(
    (key) =>
      !generatedKeys.has(key) &&
      /^traefik\.(?:(http|tcp)\.routers\.[^.]+\.rule|udp\.routers\.[^.]+\.service)$/.test(
        key,
      ),
  );
  return (
    routers.length > 0 &&
    routers.every((key) => {
      const protocol = key.split(".")[1];
      const reference = values.get(
        key.replace(/\.(rule|service)$/, ".service"),
      );
      if (reference?.includes("@") && !reference.endsWith("@docker"))
        return true;
      const ports = [...values.keys()].filter(
        (entry) =>
          entry.startsWith(`traefik.${protocol}.services.`) &&
          entry.endsWith(".loadbalancer.server.port"),
      );
      if (!reference) return ports.length === 1;
      return ports.includes(
        `traefik.${protocol}.services.${reference.replace(/@docker$/, "").toLowerCase()}.loadbalancer.server.port`,
      );
    })
  );
}

/** The http port hand-written labels route their service on, read from the labels as written; null when they name none. */
export function customLabelPort(labels: TraefikLabel[]): number | null {
  const own = labels.find(({ key }) =>
    /^traefik\.http\.services\.[^.]+\.loadbalancer\.server\.port$/i.test(key),
  );
  const port = Number(own?.value);
  return Number.isInteger(port) && port > 0 ? port : null;
}

export function overlayTraefikLabels(
  generated: string[],
  labels: TraefikLabel[],
  ownNamesOnly = false,
): string[] {
  if (!labels.length) return generated;
  const overrides = validateTraefikLabels(labels);
  if (ownNamesOnly) {
    const slug = generated.find((l) => l.startsWith("deplo.slug="))?.slice(11);
    assertOwnRouters(overrides, slug ?? null, generated);
  }
  const generatedKeys = new Set(
    generated.map((entry) => entry.slice(0, entry.indexOf("=")).toLowerCase()),
  );
  const manual = hasCompleteCustomRouting(overrides, generatedKeys);
  const result = new Map<string, string>();
  for (const entry of generated) {
    const split = entry.indexOf("=");
    const key = entry.slice(0, split).toLowerCase();
    if (manual && /^traefik\.(http|tcp|udp)\.(routers|services)\./.test(key))
      continue;
    result.set(key, entry);
  }
  if (manual) result.set("traefik.enable", "traefik.enable=true");
  if (!manual) {
    const middlewares = [
      ...new Set(
        overrides.flatMap(({ key }) => {
          const match = /^traefik\.http\.middlewares\.([^.]+)\./i.exec(key);
          return match ? [match[1]] : [];
        }),
      ),
    ];
    for (const key of generatedKeys) {
      if (
        !/^traefik\.http\.routers\.[^.]+\.rule$/.test(key) ||
        !middlewares.length
      )
        continue;
      const target = key.replace(/\.rule$/, ".middlewares");
      const current =
        result.get(target)?.split("=").slice(1).join("=").split(",") ?? [];
      result.set(
        target,
        `${target}=${[...new Set([...current, ...middlewares])].join(",")}`,
      );
    }
  }
  for (const { key, value } of overrides)
    result.set(key.toLowerCase(), `${key}=${value}`);
  return [...result.values()];
}
