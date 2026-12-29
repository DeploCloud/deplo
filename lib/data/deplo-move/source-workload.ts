import "server-only";

import { stat } from "node:fs/promises";
import { join, posix, resolve, sep } from "node:path";

import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import {
  composeTruthy,
  interpolates,
  loadComposeDoc,
  type ComposeDocShape,
} from "../../deploy/compose-lint/document";
import {
  isHostBindSource,
  volumeSource,
} from "../../deploy/compose-lint/volumes";
import { stackFilesDir } from "../../deploy/deploy-key";
import type {
  MovePauseResponse,
  MoveWorkloadInfo,
  WorkloadRef,
} from "../../deplo-move/protocol";
import { connectAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { HEALTH_HELLO_TIMEOUT_MS } from "../../infra/agent-client/deadlines";
import { VOLUME_USAGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import {
  composeHostMounts,
  isDataHostPath,
  isUnderPath,
  normalizePath,
} from "../../migration/map/volume-discovery";
import type { App } from "../../types/app";
import { appBuildsItsOwnImage } from "../../utils";
import yaml from "../../yaml";
import { loadAppGraph } from "../app-graph-load";
import { dbVolumeHostName } from "../databases/stack";
import {
  appHasFilesDir,
  appMoveVolumeNames,
  appOwnVolumeNames,
  assertSafeVolumeNames,
} from "../backups/project-descriptor";
import { dataDir } from "../../data-dir";
import {
  auth,
  requireCopying,
  requireLive,
  toRefusal,
  type MoveCaller,
} from "./source-auth";
import { pauseWorkload, resumeWorkload } from "./source-pauses";
import { MoveRefusedError } from "./source-row";

export interface Workload {
  ref: WorkloadRef;
  name: string;
  // The stack's name on its server: an app's slug, a database's host.
  slug: string;
  serverId: string;
  app: App | null;
}

function refOf(raw: Partial<WorkloadRef>): WorkloadRef {
  const id = String(raw.id ?? "").trim();
  if ((raw.kind !== "app" && raw.kind !== "database") || !id)
    throw new MoveRefusedError("Name an app or a database: kind and id.", 400);
  return { kind: raw.kind, id };
}

export async function workloadOf(raw: Partial<WorkloadRef>): Promise<Workload> {
  const ref = refOf(raw);
  if (ref.kind === "app") {
    const app = await loadAppGraph(ref.id);
    if (!app)
      throw new MoveRefusedError(
        `There is no app ${ref.id} on the old Deplo.`,
        404,
      );
    // Its data is on two servers until that move ends: copied now, it would come across half empty.
    if (app.migrateFromServerId)
      throw new MoveRefusedError(
        `${app.name} is moving to another server on the old Deplo. Try again when it is done.`,
        409,
      );
    return {
      ref,
      name: app.name,
      slug: app.slug,
      serverId: app.serverId,
      app,
    };
  }
  const [db] = await getDb()
    .select({
      name: databasesTable.name,
      host: databasesTable.host,
      serverId: databasesTable.serverId,
    })
    .from(databasesTable)
    .where(eq(databasesTable.id, ref.id))
    .limit(1);
  if (!db)
    throw new MoveRefusedError(
      `There is no database ${ref.id} on the old Deplo.`,
      404,
    );
  return {
    ref,
    name: db.name,
    slug: db.host,
    serverId: db.serverId,
    app: null,
  };
}

async function onServer<T>(
  w: Workload,
  fn: (conn: AgentConnection) => Promise<T>,
): Promise<T> {
  let conn: AgentConnection | null = null;
  try {
    conn = await connectAgent(w.serverId);
    return await fn(conn);
  } catch (e) {
    throw toRefusal(e, w.name);
  } finally {
    conn?.close();
  }
}

async function isRunning(conn: AgentConnection, w: Workload): Promise<boolean> {
  const instances = await conn.listInstances(w.ref.id, w.slug, "");
  return instances.some((i) => i.running);
}

// The same names a server move copies: the live stack's volumes, or the app's own when it has no stack.
export async function volumesOf(
  conn: AgentConnection,
  w: Workload,
): Promise<string[]> {
  if (!w.app) return [dbVolumeHostName(w.slug)];
  const stack = await conn.readStack(w.slug);
  const names = stack.exists
    ? appMoveVolumeNames(w.app, stack.yaml)
    : appOwnVolumeNames(w.app);
  assertSafeVolumeNames(w.slug, names);
  return [...new Set(names)];
}

async function presentOnly(
  conn: AgentConnection,
  names: string[],
): Promise<string[]> {
  if (names.length === 0) return names;
  const hello = await conn.hello(HEALTH_HELLO_TIMEOUT_MS);
  if (!hello.capabilities?.includes(VOLUME_USAGE_CAPABILITY)) return names;
  const usage = await conn.volumeUsage(names);
  return names.filter((n) => usage.has(n));
}

// The new side WIPES a host path before filling it, so anything the server itself runs on is never one.
const SERVER_OWNED = [
  "/var/lib/docker",
  "/var/lib/containerd",
  "/var/run",
  "/run",
  "/var/lib/deplo-agent",
  "/opt/deplo",
  "/data",
  "/etc",
  "/proc",
  "/sys",
  "/dev",
  "/boot",
  "/usr",
  "/bin",
  "/sbin",
];

// Inside, equal to, or a parent of a server path (`/var` holds `/var/lib/docker`).
export function isServerOwned(path: string): boolean {
  if (path === "/" || !isDataHostPath(path) || /^\/lib[^/]*(\/|$)/.test(path))
    return true;
  return SERVER_OWNED.some(
    (p) => p === path || isUnderPath(path, p) || isUnderPath(p, path),
  );
}

export const canonicalPath = (p: string) =>
  normalizePath(posix.normalize(p.trim()));

// Host path -> written by some mount. A path only ever bound read-only is configuration the app reads, not data.
function composeBindModes(compose: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  let doc: { services?: Record<string, { volumes?: unknown }> } | null;
  try {
    doc = yaml.load(compose) as typeof doc;
  } catch {
    return out;
  }
  for (const svc of Object.values(doc?.services ?? {})) {
    if (!Array.isArray(svc?.volumes)) continue;
    for (const raw of svc.volumes) {
      let src: string | undefined;
      let writable = true;
      if (typeof raw === "string") {
        const [from, , mode] = raw.split(":");
        src = from?.trim();
        writable = !(mode ?? "").split(",").includes("ro");
      } else if (raw && typeof raw === "object") {
        const m = raw as { source?: unknown; read_only?: unknown };
        src = typeof m.source === "string" ? m.source.trim() : undefined;
        writable = !composeTruthy(m.read_only);
      }
      if (!src?.startsWith("/")) continue;
      const path = canonicalPath(src);
      out.set(path, (out.get(path) ?? false) || writable);
    }
  }
  return out;
}

// Folders only the server that runs the stack can place: a variable, `~` or `..` in the path.
function unplacedBinds(compose: string): string[] {
  const services = loadComposeDoc<ComposeDocShape>(compose)?.services;
  const out = new Set<string>();
  for (const svc of Object.values(services ?? {})) {
    if (!Array.isArray(svc?.volumes)) continue;
    for (const raw of svc.volumes) {
      const src =
        typeof raw === "string"
          ? raw.match(/^(?:\$\{[^}]*\}|[^:])+/)?.[0]
          : volumeSource(raw);
      if (!src || !isHostBindSource(src)) continue;
      if (!src.startsWith("/") || interpolates(src)) out.add(src.trim());
    }
  }
  return [...out];
}

export function hostPathsOf(app: App): {
  copied: { path: string; allowFile: boolean }[];
  skipped: string[];
} {
  const writable = new Map<string, boolean>();
  const add = (path: string, w: boolean) =>
    writable.set(path, (writable.get(path) ?? false) || w);
  for (const v of app.volumes ?? [])
    if (v.type === "host" && v.hostPath?.trim())
      add(canonicalPath(v.hostPath), !v.readOnly);
  const modes = composeBindModes(app.compose ?? "");
  for (const m of composeHostMounts(app.compose ?? "", stackFilesDir(app.slug)))
    if (!m.stackRelative && !interpolates(m.hostPath)) {
      const path = canonicalPath(m.hostPath);
      add(path, modes.get(path) ?? true);
    }
  const copied: { path: string; allowFile: boolean }[] = [];
  const skipped = unplacedBinds(app.compose ?? "");
  for (const [path, w] of writable)
    if (w && !isServerOwned(path)) copied.push({ path, allowFile: true });
    else skipped.push(path);
  return { copied, skipped };
}

async function liveImage(
  app: App,
): Promise<{ ref: string; deploymentId: string } | null> {
  if (!appBuildsItsOwnImage(app)) return null;
  const [dep] = await getDb()
    .select({
      id: deploymentsTable.id,
      imageRef: deploymentsTable.imageRef,
      rollbackOf: deploymentsTable.rollbackOf,
      serverId: deploymentsTable.serverId,
    })
    .from(deploymentsTable)
    .where(
      and(
        eq(deploymentsTable.appId, app.id),
        eq(deploymentsTable.environment, "production"),
        eq(deploymentsTable.status, "ready"),
      ),
    )
    .orderBy(desc(deploymentsTable.createdAt), desc(deploymentsTable.seq))
    .limit(1);
  if (!dep?.imageRef) return null;
  // The image stays on the server that built it.
  if (dep.serverId && dep.serverId !== app.serverId) return null;
  return { ref: dep.imageRef, deploymentId: dep.rollbackOf ?? dep.id };
}

// lib/deploy/upload.ts: /data/uploads/<appId>/<id>/archive.<ext>.
export async function uploadOf(
  app: App,
): Promise<{ path: string; filename: string } | null> {
  if (app.source !== "upload" || !app.upload?.path) return null;
  const root = resolve(join(dataDir(), "uploads", app.id));
  const path = resolve(app.upload.path);
  if (!path.startsWith(root + sep)) return null;
  try {
    if (!(await stat(path)).isFile()) return null;
  } catch {
    return null;
  }
  return { path, filename: app.upload.filename };
}

export async function moveWorkload(
  caller: MoveCaller,
  raw: Partial<WorkloadRef>,
): Promise<MoveWorkloadInfo> {
  const row = await auth(caller);
  requireCopying(row);
  const w = await workloadOf(raw);
  const live = await onServer(w, async (conn) => ({
    running: await isRunning(conn, w),
    volumes: await presentOnly(conn, await volumesOf(conn, w)),
  }));
  const app = w.app;
  const host = app ? hostPathsOf(app) : { copied: [], skipped: [] };
  return {
    ...w.ref,
    name: w.name,
    slug: w.slug,
    serverId: w.serverId,
    running: live.running,
    volumes: live.volumes,
    files: app ? appHasFilesDir(app) : false,
    hostPaths: host.copied,
    skippedHostPaths: host.skipped,
    image: app ? await liveImage(app) : null,
    upload: app
      ? await uploadOf(app).then((u) => (u ? { filename: u.filename } : null))
      : null,
  };
}

export async function movePause(
  caller: MoveCaller,
  raw: Partial<WorkloadRef>,
): Promise<MovePauseResponse> {
  const row = await auth(caller);
  requireCopying(row);
  const w = await workloadOf(raw);
  await refuseWhileDeploying(w);
  try {
    const paused = await pauseWorkload(
      row.id,
      { ref: w.ref, name: w.name, serverId: w.serverId, stack: w.slug },
      () => onServer(w, (conn) => isRunning(conn, w)),
    );
    // One queued just before the pause would start the app again under the copy.
    await refuseWhileDeploying(w).catch(async (e) => {
      await resumeWorkload(row.id, w.ref);
      throw e;
    });
    return paused;
  } catch (e) {
    throw toRefusal(e, w.name);
  }
}

async function refuseWhileDeploying(w: Workload): Promise<void> {
  if (!w.app) return;
  const running = await getDb().$count(
    deploymentsTable,
    and(
      eq(deploymentsTable.appId, w.ref.id),
      isNull(deploymentsTable.previewId),
      inArray(deploymentsTable.status, ["queued", "building"]),
    ),
  );
  if (running > 0)
    throw new MoveRefusedError(
      `${w.name} is being deployed on the old Deplo. Try again once that deploy ends.`,
      409,
    );
}

// `resumed: false`: there was no lease to give back - it lapsed, so the workload already started again.
export async function moveResume(
  caller: MoveCaller,
  raw: Partial<WorkloadRef>,
): Promise<{ resumed: boolean }> {
  const row = await auth(caller);
  requireLive(row);
  const ref = refOf(raw);
  try {
    return { resumed: await resumeWorkload(row.id, ref) };
  } catch (e) {
    throw toRefusal(e);
  }
}
