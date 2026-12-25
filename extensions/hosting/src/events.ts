import type { EventName, EventPayload } from "@deplocloud/sdk/manifest";

type Handler = (event: EventPayload) => Promise<void>;

export const events = {
  "deployment.succeeded": async () => {},
  "deployment.failed": async () => {},
  "database.ready": async () => {},
  "team.usage_high": async () => {},
  "server.offline": async () => {},
  "server.online": async () => {},
} satisfies Partial<Record<EventName, Handler>>;
