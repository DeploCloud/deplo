import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";

/** Gives a domain the name its server's new address makes; one somebody already has leaves it as it was. */
export async function renameRehosted(
  id: string,
  name: string,
  db: ReturnType<typeof getDb> | DbTx = getDb(),
): Promise<boolean> {
  const renamed = await db
    .update(domainsTable)
    // Such a name resolves to the address it carries, so it is right by construction.
    .set({ name, status: "valid" })
    .where(
      and(
        eq(domainsTable.id, id),
        sql`not exists (select 1 from domains o where o.name = ${name}
          and coalesce(o.path_prefix, '') = coalesce(${domainsTable.pathPrefix}, ''))`,
      ),
    )
    .returning({ id: domainsTable.id });
  return renamed.length > 0;
}
