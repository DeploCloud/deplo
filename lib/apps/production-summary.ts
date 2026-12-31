import type { App } from "@/lib/types/app";
import { usesPastedCompose } from "@/lib/utils";

// A key under app.production.hint; `branch` or `image` fills its <code>.
interface ProductionHint {
  auto: boolean;
  kind:
    | "pastedCompose"
    | "autoOffTags"
    | "autoOffBranch"
    | "tags"
    | "watchPaths"
    | "branch"
    | "image"
    | "upload";
  branch?: string;
  image?: string;
}

// The footer states what ships production, so it reads every switch a push goes through.
// A suspended App ships nothing, so it gets no footer (DEP-279).
export function productionHint(
  app: Pick<
    App,
    "source" | "repo" | "compose" | "dockerImage" | "autoDeploy"
  > & { storeManaged?: boolean },
  readOnly = false,
): ProductionHint | null {
  // The App Store ships it, and its Updates page says when.
  if (readOnly || app.storeManaged) return null;
  if (usesPastedCompose(app)) return { auto: false, kind: "pastedCompose" };
  if (app.repo) {
    const branch = app.repo.branch;
    const tags = app.repo.triggerType === "tag";
    if (!app.autoDeploy)
      return tags
        ? { auto: false, kind: "autoOffTags" }
        : { auto: false, kind: "autoOffBranch", branch };
    if (tags) return { auto: true, kind: "tags" };
    if (app.repo.watchPaths?.length)
      return { auto: true, kind: "watchPaths", branch };
    return { auto: true, kind: "branch", branch };
  }
  if (app.source === "docker-image" && app.dockerImage)
    return { auto: false, kind: "image", image: app.dockerImage };
  if (app.source === "upload") return { auto: false, kind: "upload" };
  return null;
}

export interface RuntimeContainerLike {
  name: string;
  service: string;
  state: string;
  health: string;
  restartCount: number;
  startedAtUnix?: number;
  running: boolean;
  exposed: boolean;
  // The server it is on, by name, when the App runs on several.
  server?: string | null;
}

export interface RuntimeLike {
  total: number;
  running: number;
  missing: string[];
  unreachable: boolean;
  containers: RuntimeContainerLike[];
}

// `dot` is a StatusDot status; `rank` puts what needs a look first; `state` is a key under app.containers.state.
interface ContainerRow {
  key: string;
  label: string;
  state:
    | "restarting"
    | "stopped"
    | "unhealthy"
    | "starting"
    | "running"
    | "notCreated";
  dot: "running" | "restarting" | "unhealthy" | "stopped";
  rank: number;
  restarts: number;
  startedAtUnix: number;
  exposed: boolean;
  container: string | null;
}

function rowFor(c: RuntimeContainerLike): ContainerRow {
  const base = {
    key: c.name,
    label: (c.service || c.name) + (c.server ? ` · ${c.server}` : ""),
    restarts: c.restartCount,
    startedAtUnix: c.running ? (c.startedAtUnix ?? 0) : 0,
    exposed: c.exposed,
    container: c.name,
  };
  if (c.state === "restarting")
    return { ...base, state: "restarting", dot: "restarting", rank: 0 };
  if (!c.running) return { ...base, state: "stopped", dot: "stopped", rank: 1 };
  if (c.health === "unhealthy")
    return { ...base, state: "unhealthy", dot: "unhealthy", rank: 0 };
  if (c.health === "starting")
    return { ...base, state: "starting", dot: "unhealthy", rank: 0 };
  return { ...base, state: "running", dot: "running", rank: 2 };
}

export function containerRows(runtime: RuntimeLike): ContainerRow[] {
  const missing: ContainerRow[] = runtime.missing.map((service) => ({
    key: `missing:${service}`,
    label: service,
    state: "notCreated",
    dot: "stopped",
    rank: 1,
    restarts: 0,
    startedAtUnix: 0,
    exposed: false,
    container: null,
  }));
  return [...runtime.containers.map(rowFor), ...missing].sort(
    (a, b) => a.rank - b.rank || a.label.localeCompare(b.label),
  );
}

// `text` is a key under app.containers.summary, read with `running` and `total`.
export function containersSummary(runtime: RuntimeLike): {
  dot: "running" | "unhealthy" | "stopped";
  text: "unreachable" | "none" | "stopped" | "running" | "partial";
  running: number;
  total: number;
} {
  const total = runtime.total + runtime.missing.length;
  const counts = { running: runtime.running, total };
  if (runtime.unreachable)
    return { dot: "stopped", text: "unreachable", ...counts };
  if (total === 0) return { dot: "stopped", text: "none", ...counts };
  if (runtime.running === 0)
    return { dot: "stopped", text: "stopped", ...counts };
  const rows = containerRows(runtime);
  if (rows.every((r) => r.dot === "running"))
    return { dot: "running", text: "running", ...counts };
  return { dot: "unhealthy", text: "partial", ...counts };
}
