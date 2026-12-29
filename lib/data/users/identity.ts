import "server-only";

import { inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { avatarUrlFor } from "../../avatar";
import type { VarAuthor } from "../../types/identity";

export async function loadUserIdentities(
  ids: readonly (string | null | undefined)[],
): Promise<Map<string, VarAuthor>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const rows = await getDb()
    .select({
      id: usersTable.id,
      name: usersTable.name,
      username: usersTable.username,
      avatarColor: usersTable.avatarColor,
      image: usersTable.image,
      email: usersTable.email,
    })
    .from(usersTable)
    .where(inArray(usersTable.id, unique));
  return new Map(
    rows.map(
      (r) =>
        [
          r.id,
          {
            id: r.id,
            name: r.name,
            username: r.username,
            avatarColor: r.avatarColor,
            avatarUrl: avatarUrlFor(r),
          },
        ] as const,
    ),
  );
}

export function authorOf(
  id: string | null,
  authors: Map<string, VarAuthor>,
  extension?: string | null,
): VarAuthor | null {
  const person = (id && authors.get(id)) || null;
  if (!extension) return person;
  return person
    ? { ...person, extension }
    : {
        id: `ext:${extension}`,
        name: extension,
        username: extension,
        avatarColor: "",
        avatarUrl: null,
        extension,
      };
}
