import "server-only";

import { randomUUID } from "node:crypto";

import { createPubSub } from "@graphql-yoga/subscription";
import { Client } from "pg";
import { eq } from "drizzle-orm";

import { databaseUrl, getPool, isPostgresEnabled, isTestEnv } from "../db/pg";
import { getDb } from "../db/client";
import { apps } from "../db/schema/control-plane/apps";

type Channels = {
  appChanged: [id: string, payload: string];
  appActivity: [topic: string, payload: string];
  migrationActivity: [topic: string, payload: string];
  databaseChanged: [id: string, payload: string];
  teamChanged: [teamId: string, payload: string];
};
type ServicePubSub = ReturnType<typeof createPubSub<Channels>>;

const PUBSUB_KEY = Symbol.for("deplo.graphql.pubsub.singleton");
const g = globalThis as unknown as { [PUBSUB_KEY]?: ServicePubSub };

export const pubSub: ServicePubSub = (g[PUBSUB_KEY] ??=
  createPubSub<Channels>());

// appActivity is keyed by team: an App's change wakes only its own team's open tabs.
export function publishAppChanged(appId: string): void {
  emit("appChanged", appId, appId);
  void getDb()
    .select({ teamId: apps.teamId })
    .from(apps)
    .where(eq(apps.id, appId))
    .limit(1)
    .then(([row]) => {
      if (row) emit("appActivity", row.teamId, appId);
    })
    .catch(() => {});
}

export const MIGRATION_ACTIVITY_TOPIC = "instance";

export function publishMigrationChanged(): void {
  emit("migrationActivity", MIGRATION_ACTIVITY_TOPIC, MIGRATION_ACTIVITY_TOPIC);
}

export function publishDatabaseChanged(databaseId: string): void {
  emit("databaseChanged", databaseId, databaseId);
}

/** What changed: someone's action or a finished deploy, a backup run, a cron run, an extension's run. */
export type TeamChangeKind = "activity" | "backup" | "cron" | "extension";

/** Tells the team's open tabs their cached pages may be stale; they refresh on their own pace. */
export function publishTeamChanged(
  teamId: string,
  kind: TeamChangeKind,
  actorUserId: string | null = null,
): void {
  emit("teamChanged", teamId, JSON.stringify({ k: kind, a: actorUserId }));
}

const NOTIFY_CHANNEL = "deplo_pubsub";

export const PUBSUB_INSTANCE = `${process.pid}-${randomUUID()}`;

const CHANNELS: readonly (keyof Channels)[] = [
  "appChanged",
  "appActivity",
  "migrationActivity",
  "databaseChanged",
  "teamChanged",
];

interface RemoteMessage {
  i: string;
  c: keyof Channels;
  k: string;
  p: string;
}

export function decodeRemote(raw: string): RemoteMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof m !== "object" || m === null) return null;
  const { i, c, k, p } = m as Record<string, unknown>;
  if (typeof i !== "string" || i === PUBSUB_INSTANCE) return null;
  if (typeof c !== "string" || !CHANNELS.includes(c as keyof Channels))
    return null;
  if (typeof k !== "string" || typeof p !== "string") return null;
  return { i, c: c as keyof Channels, k, p };
}

function emit(channel: keyof Channels, key: string, payload: string): void {
  pubSub.publish(channel, key, payload);
  if (!bridgeEnabled()) return;
  void getPool()
    .query("select pg_notify($1, $2)", [
      NOTIFY_CHANNEL,
      JSON.stringify({ i: PUBSUB_INSTANCE, c: channel, k: key, p: payload }),
    ])
    .catch((e: unknown) => {
      console.warn(
        `[deplo] live-update notify failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    });
}

function bridgeEnabled(): boolean {
  return isPostgresEnabled() && !isTestEnv();
}

interface BridgeState {
  client: Client | null;
  retry: ReturnType<typeof setTimeout> | null;
}
const BRIDGE_KEY = Symbol.for("deplo.graphql.pubsub.bridge");
const gb = globalThis as unknown as { [BRIDGE_KEY]?: BridgeState };
const bridge: BridgeState = (gb[BRIDGE_KEY] ??= { client: null, retry: null });

export function startPubSubBridge(): void {
  if (!bridgeEnabled() || bridge.client || bridge.retry) return;
  const client = new Client({
    connectionString: databaseUrl(),
    connectionTimeoutMillis: 10_000,
  });
  bridge.client = client;
  client.on("notification", (msg) => {
    if (msg.channel !== NOTIFY_CHANNEL || !msg.payload) return;
    const m = decodeRemote(msg.payload);
    if (m) pubSub.publish(m.c, m.k, m.p);
  });
  client.on("error", (e: unknown) => {
    console.warn(
      `[deplo] live-update bridge lost: ${e instanceof Error ? e.message : String(e)}`,
    );
    reconnect(client);
  });
  client.on("end", () => reconnect(client));
  client
    .connect()
    .then(() => client.query(`LISTEN ${NOTIFY_CHANNEL}`))
    .then(() => console.log("[deplo] live-update bridge listening"))
    .catch((e: unknown) => {
      console.warn(
        `[deplo] live-update bridge could not start: ${e instanceof Error ? e.message : String(e)}`,
      );
      reconnect(client);
    });
}

function reconnect(client: Client): void {
  if (bridge.client !== client) return;
  bridge.client = null;
  void client.end().catch(() => {});
  bridge.retry = setTimeout(() => {
    bridge.retry = null;
    startPubSubBridge();
  }, 3000);
  bridge.retry.unref?.();
}

export async function stopPubSubBridge(): Promise<void> {
  if (bridge.retry) clearTimeout(bridge.retry);
  bridge.retry = null;
  const client = bridge.client;
  bridge.client = null;
  if (client) await client.end().catch(() => {});
}
