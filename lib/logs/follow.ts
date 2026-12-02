import type { AttachHandle } from "../attach/types";
import type {
  AgentConnection,
  FollowLogsOptions,
} from "../infra/agent-client/connection";
import { readAgent } from "../infra/agent-client/connect";
import { mergeReplicaLogs } from "./merge-replicas";

// What the logs stream is named in the viewer: the replica group, or the one container.
export function logsStreamName(
  group: { name: string; service: string; replica?: string | null }[],
): string {
  return group.length > 1 ? group[0]!.service : group[0]!.name;
}

// One container's logs, or every replica's merged into one stream and tagged `web-1`, `web-2`.
export function followGroup(
  conn: AgentConnection,
  appId: string,
  group: { name: string; replica?: string | null }[],
  tail: number,
  opts?: FollowLogsOptions,
): AttachHandle {
  if (group.length === 1)
    return conn.followLogs(appId, group[0]!.name, tail, opts);
  const sources = [];
  try {
    for (const c of group)
      sources.push({
        tag: c.replica ?? c.name,
        handle: conn.followLogs(appId, c.name, tail, {
          ...opts,
          timestamps: true,
        }),
      });
  } catch (e) {
    for (const s of sources) s.handle.close();
    throw e;
  }
  return mergeReplicaLogs(sources, { timestamps: opts?.timestamps ?? false });
}

type LogContainer = { name: string; replica?: string | null };

// What `resolveLogsTarget` found: the server and the containers to read there.
export interface LogsPlace {
  server: { id: string };
  group: LogContainer[];
}

// The stream of an App's logs and what to close with it.
export async function openLogs(
  appId: string,
  place: LogsPlace,
  tail: number,
  opts?: FollowLogsOptions,
): Promise<{ handle: AttachHandle; close: () => void }> {
  const conn = await readAgent(place.server.id);
  return {
    handle: followGroup(conn, appId, place.group, tail, opts),
    close: () => conn.close(),
  };
}
