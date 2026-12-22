import "server-only";

// Group 5 of the writes: what belongs to the team itself, its notification channels and registries.
import type { NotificationChannel, Registry } from "@deplocloud/sdk/manifest";

import { DEFAULT_ALERTS } from "../../alerts";
import {
  deleteNotificationChannel,
  listNotificationChannels,
  saveNotificationChannel,
  sendTestNotification,
} from "../../data/notifications";
import {
  addRegistry,
  deleteRegistry,
  listRegistries,
  type RegistryDTO,
} from "../../data/registries";
import type { NotificationChannelInstance } from "../../types/notification";
import { alertsOf, EVENT_OF } from "../events";
import type { WriteRunners } from "./executor-app";

// The address already comes masked: rowToInstance hides it from any extension.
const channel = (c: NotificationChannelInstance): NotificationChannel => ({
  id: c.id,
  kind: c.kind,
  name: c.name,
  enabled: c.enabled,
  url: c.url,
  target: c.target,
  events: c.alerts.map((a) => EVENT_OF[a]).filter((e) => e !== null),
});

const registry = (r: RegistryDTO): Registry => ({
  id: r.id,
  name: r.name,
  type: r.type,
  registryUrl: r.registryUrl,
  username: r.username,
  createdAt: r.createdAt,
});

export const TEAM_WRITES: WriteRunners<
  "notifications.manage" | "registries.manage"
> = {
  "notifications.manage": async (i) => {
    if (i.op === "list") return (await listNotificationChannels()).map(channel);
    if (i.op === "test") await sendTestNotification(i.id);
    else if (i.op === "delete") await deleteNotificationChannel(i.id);
    else {
      const { events, secret, secret2, ...rest } = i;
      // An alert no event names stays as the team left it.
      const before =
        i.op === "update"
          ? (await listNotificationChannels()).find((c) => c.id === i.id)
          : undefined;
      const kept = (before?.alerts ?? DEFAULT_ALERTS).filter(
        (a) => EVENT_OF[a] === null,
      );
      return channel(
        await saveNotificationChannel(i.op === "update" ? i.id : null, {
          ...rest,
          alerts: [...alertsOf(events), ...kept],
          secrets: { secret, secret2 },
        }),
      );
    }
    return null;
  },
  "registries.manage": async (i) => {
    if (i.op === "list") return (await listRegistries()).map(registry);
    if (i.op === "add") await addRegistry(i);
    else await deleteRegistry(i.id);
    return null;
  },
};
