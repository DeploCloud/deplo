import { builder } from "../../builder";
import { ImportRunRef } from "./run-types";
import { pubSub, MIGRATION_ACTIVITY_TOPIC } from "../../pubsub";
import { liveStream } from "../../live-stream";
import {
  headerMigrationForTeam,
  type ImportRunDTO,
} from "@/lib/data/migration-import/run-queries";
import { membershipFor } from "@/lib/membership";
import { userError } from "../../../i18n/user-error";

builder.subscriptionFields((t) => ({
  activeMigration: t.field({
    type: ImportRunRef,
    nullable: true,
    description:
      'Experimental: Emits the migration this team currently has in flight - or, once it is done, the finished run until somebody closes its report - or null. Fires once immediately, then whenever a run starts, moves on or ends - it is what the header chip and the wizard\'s panel read. Deliberately NOT gated on `create_projects`: "somebody is moving a platform into this team right now" is a warning every member needs.',
    authScopes: { loggedIn: true },
    subscribe: (_root, _args, ctx) =>
      activeMigrationStream(ctx.teamId, ctx.viewer?.id ?? null),
    resolve: (run) => run,
  }),
}));

export function activeMigrationStream(
  teamId: string | null,
  userId: string | null,
) {
  return liveStream(
    async function* (track): AsyncGenerator<ImportRunDTO | null> {
      if (!teamId || !userId) throw userError("api.notSignedIn");
      const isMember = async () =>
        Boolean(await membershipFor(userId, teamId).catch(() => null));
      const pings = track(
        pubSub.subscribe("migrationActivity", MIGRATION_ACTIVITY_TOPIC),
      );
      let last = await headerMigrationForTeam(teamId);
      yield last;
      for await (const ping of pings) {
        void ping;
        if (!(await isMember())) return;
        const next = await headerMigrationForTeam(teamId);
        if (sameRun(last, next)) continue;
        last = next;
        yield next;
      }
    },
  );
}

function sameRun(a: ImportRunDTO | null, b: ImportRunDTO | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.id === b.id &&
    a.status === b.status &&
    a.lastPath === b.lastPath &&
    a.phase === b.phase &&
    a.doneSteps === b.doneSteps &&
    a.totalSteps === b.totalSteps &&
    a.stepLabel === b.stepLabel &&
    a.heartbeatAt === b.heartbeatAt &&
    a.created === b.created &&
    a.skipped === b.skipped &&
    a.failed === b.failed &&
    a.manual === b.manual &&
    a.blocking === b.blocking
  );
}
