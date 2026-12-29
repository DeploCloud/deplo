import type { Activity, ActivityRun, ActivityType } from "@/lib/types/activity";
import type { DatabaseType } from "@/lib/types/database";
import type { VarAuthor } from "@/lib/types/identity";

export interface ActivityItem {
  id: string;
  type: ActivityType;
  message: string;
  mentionAt?: number | null;
  actor: string;
  actorUserId?: string | null;
  actorUser: VarAuthor | null;
  actorProvider: string | null;
  actorExtension?: string | null;
  createdAt: string;
  appId: string | null;
  databaseId: string | null;
  // Null on what happened with no team: a run's steps are then the ones with none.
  teamId?: string | null;
  run?: ActivityRun | null;
  cursor: string;
}

export type AppLinks = Record<
  string,
  { name: string; slug: string; logo?: string | null }
>;

export type DatabaseLinks = Record<
  string,
  { name: string; logo: string | null; type: DatabaseType }
>;

export function toAppLinks(
  apps: { id: string; name: string; slug: string; logo: string | null }[],
): AppLinks {
  return Object.fromEntries(
    apps.map((a) => [a.id, { name: a.name, slug: a.slug, logo: a.logo }]),
  );
}

export function toDatabaseLinks(
  databases: {
    id: string;
    name: string;
    logo: string | null;
    type: DatabaseType;
  }[],
): DatabaseLinks {
  return Object.fromEntries(
    databases.map((d) => [d.id, { name: d.name, logo: d.logo, type: d.type }]),
  );
}

export const namesBySlug = (extensions: { slug: string; name: string }[]) =>
  Object.fromEntries(extensions.map((e) => [e.slug, e.name]));

export function toActivityItem(a: Activity): ActivityItem {
  return {
    id: a.id,
    type: a.type,
    message: a.message,
    mentionAt: a.mentionAt,
    actor: a.actor,
    actorUserId: a.actorUserId,
    actorUser: a.actorUser,
    actorProvider: a.actorProvider,
    actorExtension: a.actorExtension,
    createdAt: a.createdAt,
    appId: a.appId,
    databaseId: a.databaseId,
    teamId: a.teamId,
    run: a.run,
    cursor: `${a.createdAt}|${a.seq}`,
  };
}
