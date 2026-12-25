import type { IpAssignment, PoolAddress } from "@deplocloud/sdk/manifest";
import { type Fn, type IpKind, ok } from "../shared/types";

const list: Fn<{ serverId: string }, PoolAddress[]> = async () => ok([]);

/** Null is out of the pool. */
const setKind: Fn<
  { serverId: string; address: string; kind: IpKind | null },
  null
> = async () => ok(null);

const assign: Fn<
  { serverId: string; address: string; serviceId: string },
  null
> = async () => ok(null);

const release: Fn<{ serviceId: string; address: string }, null> = async () =>
  ok(null);

const history: Fn<{ address: string }, IpAssignment[]> = async () => ok([]);

export const functions = {
  "ips.list": list,
  "ips.set_kind": setKind,
  "ips.assign": assign,
  "ips.release": release,
  "ips.history": history,
};
