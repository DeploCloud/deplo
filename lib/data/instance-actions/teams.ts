import "server-only";

import { eq } from "drizzle-orm";

import { MANAGED_CEILING, SINGLE_APP_CEILING } from "../../capabilities";
import { getDb } from "../../db/client";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { v1AppStatus } from "../../extensions/host/v1";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { recordActivity } from "../activity";
import { applyTeamSmtp } from "../hosting/smtp";
import { readUser } from "../members/user-account";
import { writeTeamQuota } from "../quotas/quota";
import { insertCeiling, writeTeamCeiling } from "../team-lifecycle/ceiling";
import {
  cancelScheduledClosure,
  keepingAdminsATeam,
  scheduleTeamClosure,
} from "../team-lifecycle/closure";
import {
  readInstanceTeamApps,
  readInstanceTeams,
} from "../team-lifecycle/list";
import {
  applyTeamSuspension,
  lifecycleLock,
  releaseTeamSuspension,
} from "../team-lifecycle/suspension";
import { insertTeam, renameTeam } from "../teams";
import { requireInstanceBadge } from "./gate";
import { onceSaved, whenFree } from "./on-saved";
import type { InstanceRunners } from "./runners";

const PRESET = { one_app: SINGLE_APP_CEILING, managed: MANAGED_CEILING };
const ACCEPTED = { accepted: true as const };

export const teamActions: InstanceRunners<
  | "teams.provision"
  | "teams.rename"
  | "teams.suspend"
  | "teams.reactivate"
  | "teams.close"
  | "teams.cancel_close"
  | "teams.ceiling"
  | "teams.quota"
  | "teams.smtp"
  | "instance.teams.read"
> = {
  "teams.provision": async (i, { actor }) => {
    requireInstanceBadge("manage_services");
    if (!(await readUser({ userId: i.ownerUserId })))
      throw userError("account.userNotFound");
    // One transaction: a customer never owns a team without its ceiling.
    const team = await getDb().transaction(async (tx) => {
      const made = await insertTeam(tx, i);
      await insertCeiling(tx, made.id, PRESET[i.preset]);
      await tx
        .update(teamsTable)
        .set({
          deleteWhenEmpty: i.deleteWhenEmpty,
          plannedServerId: i.serverId ?? null,
        })
        .where(eq(teamsTable.id, made.id));
      return made;
    });
    await recordActivity(
      "instance",
      activityText("teams.created"),
      actor,
      null,
      team.id,
    );
    return { teamId: team.id, slug: team.slug };
  },
  "teams.rename": async ({ teamId, name }, { actor }) => {
    requireInstanceBadge("manage_services");
    await renameTeam(teamId, name, { actor });
    return null;
  },
  "teams.suspend": async ({ teamId, reason, payUrl }, { actor }) => {
    requireInstanceBadge("manage_services");
    await whenFree(lifecycleLock(teamId));
    return onceSaved(`teams.suspend of ${teamId}`, (saved) =>
      applyTeamSuspension(teamId, {
        reason,
        payUrl,
        actor,
        onSaved: () => saved(ACCEPTED),
      }),
    );
  },
  "teams.reactivate": async ({ teamId }, { actor }) => {
    requireInstanceBadge("manage_services");
    await whenFree(lifecycleLock(teamId));
    return onceSaved(`teams.reactivate of ${teamId}`, (saved) =>
      releaseTeamSuspension(teamId, { actor, onSaved: () => saved(ACCEPTED) }),
    );
  },
  "teams.close": async ({ teamId, reason, graceDays }, { actor }) => {
    requireInstanceBadge("manage_services");
    await whenFree(lifecycleLock(teamId));
    return onceSaved(`teams.close of ${teamId}`, (saved) =>
      keepingAdminsATeam(teamId, () =>
        scheduleTeamClosure(teamId, {
          reason,
          graceDays,
          actor,
          onSaved: (closesAt) => saved({ ...ACCEPTED, closesAt }),
        }),
      ),
    );
  },
  "teams.cancel_close": async ({ teamId }, { actor }) => {
    requireInstanceBadge("manage_services");
    await whenFree(lifecycleLock(teamId));
    await cancelScheduledClosure(teamId, { actor });
    return ACCEPTED;
  },
  "teams.ceiling": async ({ teamId, preset }, { actor }) => {
    requireInstanceBadge("manage_team_limits");
    await whenFree(lifecycleLock(teamId));
    await writeTeamCeiling(teamId, preset && PRESET[preset], { actor });
    return null;
  },
  "teams.quota": async ({ teamId, quota }, { actor }) => {
    requireInstanceBadge("manage_team_limits");
    return writeTeamQuota(teamId, quota, { actor });
  },
  "teams.smtp": async ({ teamId, open }, { actor }) => {
    requireInstanceBadge("manage_team_limits");
    const { notApplied } = await applyTeamSmtp(teamId, open, { actor });
    return { notApplied };
  },
  "instance.teams.read": async ({ teamId, limit, offset }) => {
    requireInstanceBadge("view_users");
    const teams = (
      await readInstanceTeams(teamId ? { teamId } : { limit, offset })
    ).map(
      ({ avatarUrl: _avatarUrl, closureHeld: _closureHeld, ...team }) => team,
    );
    if (!teamId) return teams;
    const [team] = teams;
    if (!team) throw userError("teams.notFound");
    const apps = await readInstanceTeamApps(teamId);
    return [
      {
        ...team,
        apps: apps.map(
          ({ productionUrl, status, closureHeld: _held, ...app }) => ({
            ...app,
            url: productionUrl,
            status: v1AppStatus(status),
          }),
        ),
      },
    ];
  },
};
