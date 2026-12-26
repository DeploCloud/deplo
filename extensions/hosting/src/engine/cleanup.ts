import { queueCallback } from "../shared/outbox";
import { all } from "../shared/store";
import { lostApp, lostTeam } from "./create";
import { giveBack, letGo, unclaimed } from "./ips";
import {
  actOrGone,
  errorOf,
  type Next,
  othersIn,
  problem,
  readTeam,
  type Run,
  type Steps,
  writeQuota,
} from "./run";

// In reverse, and only what this creation made: a customer's other services keep theirs.

async function app(run: Run): Promise<Next> {
  const { service: s, data } = run;
  const id =
    s.app_id ??
    (data.apps && s.team_id ? (await lostApp(run))?.mine?.id : null);
  if (id) await actOrGone("apps.close", { appId: id, graceDays: 0 });
  run.set({ app_id: null, app_name: null, url: null });
  delete data.apps;
  return "ips";
}

async function ips(run: Run): Promise<Next> {
  const { service: s } = run;
  const [row] = await all("service_ips", { service_id: s.id }, { limit: 1 });
  if (row) {
    await letGo(s, row);
    return "ips";
  }
  if (s.ip_kind === "dedicated" && s.team_id && s.server_id) {
    const { server_id } = s;
    const pool = await actOrGone("ip.pool.read", { serverId: server_id });
    const lost = pool && (await unclaimed(run, server_id, null, pool));
    if (lost) {
      const { address, holder } = lost;
      await giveBack(s.id, { server_id, address }, holder!.assignmentId);
      return "ips";
    }
  }
  return "quota";
}

async function quota(run: Run): Promise<Next> {
  const { service: s } = run;
  if (s.mode === "app" && s.team_id && (await readTeam(s.team_id))) {
    const others = await othersIn(s.team_id, s);
    if (others.length) await writeQuota(s.team_id, others);
  }
  return "team";
}

/** A Managed service's own team; or one of single Apps that never had an App, which would stay for ever. */
async function team(run: Run): Promise<Next> {
  const { service: s, customer: c, data } = run;
  if (s.mode === "managed") {
    const id = s.team_id ?? (data.teamAt ? (await lostTeam(run))?.id : null);
    if (id) await actOrGone("teams.close", { teamId: id, graceDays: 0 });
    return "done";
  }
  if (!c.team_id && c.team_intent_at) {
    const lost = await lostTeam(run);
    if (lost) await run.saveCustomer({ team_id: lost.id });
  }
  const t = c.team_id ? await readTeam(c.team_id) : null;
  if (t && !t.closesAt && !t.appCount) {
    const waiting = (
      await all("services", { customer_id: c.id, job: "create" })
    ).some((o) => o.mode === "app");
    if (!waiting)
      await actOrGone("teams.close", { teamId: t.id, graceDays: 0 });
  }
  return "done";
}

async function done(run: Run): Promise<Next> {
  const { service: s, data } = run;
  const gone = {
    state: "failed",
    team_id: null,
    team_name: null,
    server_id: null,
  } as const;
  await queueCallback(
    { ...s, ...gone },
    "service.failed",
    data.attempt ?? s.created_at,
  );
  const why = problem(
    (s.error_code ?? "unavailable") as "unavailable",
    s.error_owner ?? "deplo",
    s.error_message ?? "",
  );
  run.over(why);
  run.set({ ...gone, ...errorOf(why) });
  return null;
}

export const CLEANUP: Steps = { app, ips, quota, team, done };
