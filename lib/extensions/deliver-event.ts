import "server-only";

import type {
  EventName,
  EventPayload,
  Manifest,
} from "@deplocloud/sdk/manifest";
import { eq } from "drizzle-orm";

import { instanceFrozen } from "../data/deplo-move/freeze";
import { getDb } from "../db/client";
import { extensionInstallations } from "../db/schema/control-plane/extensions";
import { runWorker } from "./worker-run";

/** Hands an event to every extension that subscribes to it: ids only, never the text people read. */
export async function deliverEvent(
  event: EventName,
  ids: Omit<EventPayload, "event" | "at">,
): Promise<void> {
  const rows = await getDb()
    .select()
    .from(extensionInstallations)
    .where(eq(extensionInstallations.status, "active"));
  const subscribed = rows.filter((r) =>
    (r.manifest as Manifest).permissions.includes(`events.subscribe: ${event}`),
  );
  if (!subscribed.length || (await instanceFrozen())) return;
  const payload: EventPayload = {
    event,
    at: new Date().toISOString(),
    teamId: ids.teamId,
    appId: ids.appId,
    serverId: ids.serverId,
  };
  await Promise.all(
    subscribed.map((r) =>
      runWorker(
        r.id,
        { group: "events", name: event },
        { trigger: "event", teamId: ids.teamId, input: payload },
      ),
    ),
  );
}
