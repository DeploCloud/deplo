import type { ServerCapacity } from "@deplocloud/sdk/manifest";
import { type Fn, ok } from "../shared/types";

export type ServerRow = ServerCapacity;

const list: Fn<Record<string, never>, ServerRow[]> = async () => ok([]);

const accept: Fn<{ serverId: string; accepted: boolean }, null> = async () =>
  ok(null);

export const functions = { "servers.list": list, "servers.accept": accept };
