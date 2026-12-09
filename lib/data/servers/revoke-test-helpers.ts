import { eq } from "drizzle-orm";

import { __setTestDb } from "../../db/client";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import type { TestDb } from "../../db/test-harness";

/** Runs fn while every transaction opens only after `serverId` stopped being shared with all teams. */
export async function withRevokeBeforeTransaction<T>(
  db: TestDb,
  serverId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const revoking = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop !== "transaction") return Reflect.get(target, prop, receiver);
      return async (...args: Parameters<TestDb["transaction"]>) => {
        await target
          .update(serversTable)
          .set({ allTeams: false })
          .where(eq(serversTable.id, serverId));
        return target.transaction(...args);
      };
    },
  });
  __setTestDb(revoking);
  try {
    return await fn();
  } finally {
    __setTestDb(db);
  }
}
