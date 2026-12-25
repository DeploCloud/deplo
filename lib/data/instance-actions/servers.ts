import "server-only";

import { acceptSharedUserIds } from "../hosting/server-setup";
import { serverSharesUserIds } from "../hosting/userns";
import { serverRooms } from "../quotas/placement";
import { canHostWorkloads, listAllServers } from "../servers/roster";
import { requireInstanceBadge } from "./gate";
import type { InstanceRunners } from "./runners";

export const serverActions: InstanceRunners<
  "servers.capacity" | "servers.accept"
> = {
  "servers.capacity": async () => {
    requireInstanceBadge("view_servers");
    // A server only for backups, builds or an import has nothing to sell.
    const servers = (await listAllServers()).filter(canHostWorkloads);
    const rooms = await serverRooms(servers.map((s) => s.id));
    return Promise.all(
      servers.map(async (s) => ({
        serverId: s.id,
        name: s.name,
        room: rooms.get(s.id) ?? null,
        sharedUserIds: await serverSharesUserIds(s.id),
        accepted: s.acceptSharedUserIds ?? false,
        online: s.status !== "offline",
      })),
    );
  },
  "servers.accept": async ({ serverId, accepted }, { actor }) => {
    requireInstanceBadge("manage_servers");
    await acceptSharedUserIds(serverId, accepted, { actor });
    return null;
  },
};
