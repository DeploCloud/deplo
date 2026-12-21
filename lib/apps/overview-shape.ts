export const OVERVIEW_SHAPE_COOKIE = "deplo_overview_shape";

/** How many cards each part of an Overview drew last time, so its skeleton draws as many. */
export type OverviewShape = {
  containers: number;
  apps: number;
  recent: number;
};

export type OverviewPlace = {
  team: string;
  folder?: string | null;
  project?: string | null;
  env?: string | null;
  flat?: boolean;
};

const KEEP = 12;
const MOST = { containers: 30, apps: 30, recent: 6 };
const safe = (s: string | null | undefined) => (s ?? "").replace(/[^\w-]/g, "");

export function overviewShapeKey(p: OverviewPlace): string {
  const at = p.flat
    ? "?"
    : p.folder
      ? safe(p.folder)
      : p.project
        ? `${safe(p.project)}+${safe(p.env)}`
        : "";
  return `${safe(p.team)}/${at}`;
}

function entries(cookie: string): [string, string][] {
  return cookie.split("~").flatMap((e): [string, string][] => {
    const i = e.lastIndexOf(":");
    return i > 0 ? [[e.slice(0, i), e.slice(i + 1)]] : [];
  });
}

export function readOverviewShape(
  cookie: string,
  key: string,
): OverviewShape | null {
  const n = entries(cookie)
    .find(([k]) => k === key)?.[1]
    .split(".")
    .map(Number);
  if (!n || n.length !== 3 || n.some((x) => !Number.isInteger(x) || x < 0))
    return null;
  return {
    containers: Math.min(n[0], MOST.containers),
    apps: Math.min(n[1], MOST.apps),
    recent: Math.min(n[2], MOST.recent),
  };
}

/** The cookie with `key` moved to the front at `shape`, keeping the last 12 places. */
export function rememberOverviewShape(
  cookie: string,
  key: string,
  { containers, apps, recent }: OverviewShape,
): string {
  const rest = entries(cookie).filter(([k]) => k !== key);
  return [[key, `${containers}.${apps}.${recent}`], ...rest]
    .slice(0, KEEP)
    .map(([k, v]) => `${k}:${v}`)
    .join("~");
}
