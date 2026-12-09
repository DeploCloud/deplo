import "server-only";

import { composeServiceReservedClaim } from "../../deploy/compose-lint/networks";
import { userError } from "../../i18n/user-error";
import yaml from "../../yaml";

export function normalizePath(input?: string | null): string {
  let p = (input ?? "").trim();
  if (!p) return "";
  if (/^https?:\/\//i.test(p)) {
    try {
      p = new URL(p).pathname;
    } catch {}
  }
  // Interpolated into a Traefik backtick literal inside a router rule, so these never reach the rule grammar.
  p = p.replace(/[`"\u0000-\u001f]/g, "");
  if (!p.startsWith("/")) p = `/${p}`;
  p = p.replace(/\/+$/, "");
  return p;
}

export function composeServiceNames(compose?: string | null): string[] {
  if (!compose || !compose.trim()) return [];
  try {
    const doc = yaml.load(compose) as
      { services?: Record<string, unknown> } | undefined;
    const svc = doc?.services;
    return svc && typeof svc === "object" && !Array.isArray(svc)
      ? Object.keys(svc)
      : [];
  } catch {
    return [];
  }
}

// What every domain path holds a service to: declared by this stack, and not a name Deplo reserves.
export function isRoutableService(
  compose: string | null | undefined,
  service: string,
): boolean {
  return (
    composeServiceNames(compose).includes(service) &&
    !composeServiceReservedClaim(compose, service)
  );
}

export function resolveApp(
  raw: string | undefined,
  project: { compose: string | null },
  isCompose: boolean,
): string | null {
  const service = raw?.trim();
  if (!isCompose) {
    if (service) throw userError("domains.route.containerUnsupported");
    return null;
  }
  if (!service) throw userError("domains.route.containerRequired");
  const names = composeServiceNames(project.compose);
  if (!names.includes(service))
    throw userError("domains.route.containerMissing", { service });
  // The reserved names are the platform's own on the shared network, refused at save instead of at every render.
  const claim = composeServiceReservedClaim(project.compose, service);
  if (claim) throw userError("apps.compose.reservedName", { name: claim });
  return service;
}

export function normalizeMiddlewares(input?: string[] | null): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input ?? []) {
    const m = raw.trim();
    if (!m || seen.has(m)) continue;
    if (!/^[A-Za-z0-9._@-]+$/.test(m))
      throw userError("domains.route.middlewareInvalid", { name: m });
    seen.add(m);
    out.push(m);
  }
  return out;
}

const MAX_CORS_ORIGINS = 20;

export function normalizeCorsOrigins(input?: string[] | null): string[] {
  const out: string[] = [];
  for (const raw of input ?? []) {
    const origin = raw.trim().replace(/\/+$/, "").toLowerCase();
    if (!origin || out.includes(origin)) continue;
    if (origin !== "*" && !/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(origin))
      throw userError("domains.route.originInvalid", { origin: raw.trim() });
    out.push(origin);
  }
  if (out.length > MAX_CORS_ORIGINS)
    throw userError("domains.route.originsTooMany", { max: MAX_CORS_ORIGINS });
  return out;
}
