import "server-only";

import { inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { userError } from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";
import { ADDRESS_USERS_CAPABILITY } from "../../infra/agent-client/hello-capabilities";

/** Whose ports are on the address now, as its server reads it from Docker, by name: everyone but the holder it goes to. A server that cannot say throws. */
export async function othersOn(
  serverId: string,
  address: string,
  to: { teamId: string; appId: string | null },
): Promise<string[]> {
  const conn = await connectAgent(serverId);
  let users;
  try {
    const { capabilities } = await conn.hello();
    if (!capabilities.includes(ADDRESS_USERS_CAPABILITY))
      throw userError("servers.ipPool.agentTooOld");
    const { containers, deploys } = await conn.addressUsers({ address });
    users = [...containers, ...deploys];
  } finally {
    conn.close();
  }
  const ids = users.map((u) => u.owner);
  const cols = (t: typeof appsTable | typeof databasesTable) => ({
    id: t.id,
    name: t.name,
    teamId: t.teamId,
  });
  const [apps, dbs] = await Promise.all([
    getDb()
      .select(cols(appsTable))
      .from(appsTable)
      .where(inArray(appsTable.id, ids)),
    getDb()
      .select(cols(databasesTable))
      .from(databasesTable)
      .where(inArray(databasesTable.id, ids)),
  ]);
  const known = [...apps, ...dbs];
  return users.flatMap((u) => {
    const w = known.find((k) => k.id === u.owner);
    const theirs = w?.teamId === to.teamId && (to.appId ?? w.id) === w.id;
    return theirs ? [] : [w?.name ?? u.name];
  });
}
