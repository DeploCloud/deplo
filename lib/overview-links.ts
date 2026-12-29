export interface OverviewPlacement {
  folderId?: string | null;
  projectId?: string | null;
  environmentId?: string | null;
}

/** The folder something shows in, or null for the top: one shared alone has a folder its viewer cannot open. */
export function shownFolder(
  folders: readonly { id: string }[],
): (folderId: string | null | undefined) => string | null {
  const ids = new Set(folders.map((f) => f.id));
  return (id) => (id && ids.has(id) ? id : null);
}

export function folderHref(id: string, view: "grid" | "list" = "grid"): string {
  const params = new URLSearchParams();
  params.set("folder", id);
  if (view === "list") params.set("view", "list");
  return `/?${params.toString()}`;
}

export function projectHref(
  id: string,
  view: "grid" | "list" = "grid",
): string {
  const params = new URLSearchParams();
  params.set("project", id);
  if (view === "list") params.set("view", "list");
  return `/?${params.toString()}`;
}

export function placementHref(
  p: OverviewPlacement | null | undefined,
  view: "grid" | "list" = "grid",
): string {
  if (p?.folderId) return folderHref(p.folderId, view);
  if (p?.projectId) {
    const params = new URLSearchParams();
    params.set("project", p.projectId);
    if (p.environmentId) params.set("env", p.environmentId);
    if (view === "list") params.set("view", "list");
    return `/?${params.toString()}`;
  }
  return view === "list" ? "/?view=list" : "/";
}

function placementParams(
  p: OverviewPlacement | null | undefined,
): URLSearchParams {
  const params = new URLSearchParams();
  if (p?.folderId) params.set("folder", p.folderId);
  else if (p?.projectId) {
    params.set("project", p.projectId);
    if (p.environmentId) params.set("env", p.environmentId);
  }
  return params;
}

/** The place rides along with a search, so clearing it goes back there. */
export function overviewSearchHref(
  place: OverviewPlacement,
  filter: { query: string; needs?: string; view: "grid" | "list" },
): string {
  const params = placementParams(place);
  if (filter.query.trim()) params.set("q", filter.query.trim());
  if (filter.needs) params.set("needs", filter.needs);
  if (filter.view === "list") params.set("view", "list");
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

export function newAppHref(
  p?: OverviewPlacement | null,
  opts?: {
    template?: string;
    variant?: string;
    source?: string;
    repo?: string;
    branch?: string;
    installation?: string;
    connection?: string;
    detected?: string;
    compose?: string;
  },
): string {
  const params = placementParams(p);
  for (const [k, v] of Object.entries(opts ?? {})) if (v) params.set(k, v);
  const qs = params.toString();
  return qs ? `/new?${qs}` : "/new";
}

export function templateHref(
  slug: string,
  p?: OverviewPlacement | null,
  variant?: string,
): string {
  const params = placementParams(p);
  if (variant) params.set("variant", variant);
  const qs = params.toString();
  return qs ? `/app-store/${slug}?${qs}` : `/app-store/${slug}`;
}

export function templatesHref(p?: OverviewPlacement | null): string {
  const qs = placementParams(p).toString();
  return qs ? `/app-store?${qs}` : "/app-store";
}

export function placementFromSearchParams(sp: {
  folder?: string | string[];
  project?: string | string[];
  env?: string | string[];
}): OverviewPlacement {
  const one = (v: string | string[] | undefined) =>
    (Array.isArray(v) ? v[0] : v) || null;
  const folderId = one(sp.folder);
  if (folderId) return { folderId };
  const projectId = one(sp.project);
  return projectId ? { projectId, environmentId: one(sp.env) } : {};
}
