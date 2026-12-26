import type { InstanceTeam } from "@deplocloud/sdk/manifest";
import { sendActivation } from "../activation";
import { attempt } from "../shared/host";
import { queueCallback } from "../shared/outbox";
import { all, one, update } from "../shared/store";
import type { ServiceRow } from "../shared/types";
import { holderOf, settleIps } from "./ips";
import {
  act,
  allTeams,
  at,
  dataOf,
  fail,
  type JobData,
  mayBeInFlight,
  type Next,
  openTeam,
  othersIn,
  problem,
  readTeam,
  Refused,
  resourcesOf,
  type Run,
  SOON,
  shortName,
  type Steps,
  TEAM_STOPPED,
  teamName,
  writeQuota,
} from "./run";

const EMAIL_IN_USE = problem(
  "email_in_use",
  "provider",
  "The customer's email belongs to a Deplo user who is not linked to this customer. Link them from the customer's page, then try again.",
);
const NO_ADDRESS = problem(
  "no_capacity",
  "provider",
  "The server has no free dedicated IP address. Add one in IP addresses, then try again.",
);

/** Says on the customer's row that a user, or a team, is being made: of two runs, one gets to do it. */
async function intend(
  run: Run,
  column: "user_intent_at" | "team_intent_at",
  more: { team_name?: string } = {},
): Promise<boolean> {
  const { customer: c } = run;
  const set = { [column]: at(), ...more };
  const count = await update(
    "customers",
    { id: c.id, [column]: c[column] },
    set,
  );
  if (count === 1) Object.assign(c, set);
  return count === 1;
}

const likeText = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/** Whether a user found by email could be somebody else's: only one of ours, not yet entered, is taken over. */
async function isOurs(run: Run, user: NonNullable<Run["user"]>) {
  if (user.staff || user.activated) return false;
  const { id, email } = run.customer;
  const [linked, asking] = await Promise.all([
    one("customers", { user_id: user.userId, id: { ne: id } }),
    // Another billing asked for the same email and did not hear back: the user may be theirs.
    one("customers", {
      email: { like: likeText(email) },
      id: { ne: id },
      user_id: null,
      user_intent_at: { ne: null },
    }),
  ]);
  return !linked && !asking;
}

async function user(run: Run): Promise<Next> {
  const { customer: c } = run;
  if (c.user_id) {
    run.user = await act("users.read", { userId: c.user_id });
    if (run.user) {
      const { activated } = run.user;
      if (activated !== c.activated) await run.saveCustomer({ activated });
      return "team";
    }
    // The account went with its last team.
    await run.saveCustomer({
      user_id: null,
      user_intent_at: null,
      activated: false,
    });
  }
  const asked = c.user_intent_at;
  if (asked) {
    const found = await act("users.read", { email: c.email });
    if (found) {
      if (!(await isOurs(run, found))) {
        await run.saveCustomer({ user_intent_at: null });
        return fail(run, EMAIL_IN_USE);
      }
      run.user = found;
      await run.saveCustomer({ user_id: found.userId });
      return "team";
    }
    if (mayBeInFlight(asked)) return SOON;
  }
  if (!(await intend(run, "user_intent_at"))) return SOON;
  const input = {
    email: c.email,
    name: shortName(c.name),
    locale: c.locale ?? "en",
  };
  const made = await attempt("users.provision", input);
  if (made.code === "CONFLICT") {
    // Asked before, it may be the one of a lost answer: the next look says it.
    if (asked) return SOON;
    await run.saveCustomer({ user_intent_at: null });
    return fail(run, EMAIL_IN_USE);
  }
  if (made.code !== undefined) throw new Refused(made.code, made.message);
  run.user = { ...input, ...made.value, activated: false, staff: false };
  await run.saveCustomer({ user_id: made.value.userId });
  return "team";
}

/** A team Deplo made for this customer and whose answer was lost: empty, and named by nobody. */
export async function lostTeam(run: Run): Promise<InstanceTeam | null> {
  const { service: s, customer: c } = run;
  const single = s.mode === "app";
  const name = (single && c.team_name) || teamName(c.name, s.mode);
  for (const t of await allTeams())
    if (
      t.ownerUserId === c.user_id &&
      t.name === name &&
      t.deleteWhenEmpty === single &&
      !t.appCount &&
      !t.databaseCount &&
      !(await one("services", { team_id: t.id })) &&
      !(await one("customers", { team_id: t.id }))
    )
      return t;
  return null;
}

const stopOf = (s: ServiceRow) => dataOf(s).teamStop;

async function team(run: Run): Promise<Next> {
  const { service: s, customer: c, data } = run;
  const single = s.mode === "app";
  const known = single ? c.team_id : s.team_id;
  const keep = async (id: string, name: string) => {
    if (single) await run.saveCustomer({ team_id: id, team_name: name });
    // Its name goes with it only when it is the service's own: the other one is the customer's.
    if (single) run.set({ team_id: id });
    else await run.save({ team_id: id, team_name: name });
    return "quota";
  };
  if (known) {
    const t = await readTeam(known);
    if (t) {
      try {
        if (t.suspendedAt && t.closesAt) {
          data.teamStop = t.suspendedAt;
          await run.save();
        } else if (t.suspendedAt) {
          const rows = await all("services", { team_id: t.id });
          if (![s, ...rows].some((r) => stopOf(r) === t.suspendedAt))
            return fail(run, TEAM_STOPPED);
        }
        if (!(await openTeam(t))) return fail(run, TEAM_STOPPED);
        delete data.teamStop;
      } catch (e) {
        // It may be on its way out with its last App: then the next look finds no team.
        if (e instanceof Refused) return SOON;
        throw e;
      }
      run.set({ team_id: known });
      return "quota";
    }
    if (single)
      await run.saveCustomer({
        team_id: null,
        team_name: null,
        team_intent_at: null,
      });
    else run.set({ team_id: null, team_name: null });
    // The account may have gone with it.
    return "user";
  }
  const asked = single ? c.team_intent_at : data.teamAt;
  if (asked) {
    const lost = await lostTeam(run);
    if (lost) return keep(lost.id, lost.name);
    if (mayBeInFlight(asked)) return SOON;
  }
  const name = teamName(c.name, s.mode);
  if (single) {
    if (!(await intend(run, "team_intent_at", { team_name: name })))
      return SOON;
  } else {
    data.teamAt = at();
    await run.save();
  }
  const { teamId } = await act("teams.provision", {
    name,
    ownerUserId: c.user_id!,
    preset: single ? "one_app" : "managed",
    deleteWhenEmpty: single,
  });
  return keep(teamId, name);
}

async function quota(run: Run): Promise<Next> {
  const { service: s, data } = run;
  const others = s.mode === "app" ? await othersIn(s.team_id!, s) : [];
  try {
    await writeQuota(s.team_id!, [...others, s]);
  } catch (e) {
    if (!(e instanceof Refused) || e.unclear) throw e;
    if (e.code === "NOT_FOUND") return "user";
    return fail(
      run,
      problem(
        "no_capacity",
        "provider",
        `Deplo does not give the team this plan: ${e.message}`,
      ),
    );
  }
  if (others.some((o) => o.app_id)) data.counted = true;
  return "team_ips";
}

async function addresses(run: Run, step: string, after: string): Promise<Next> {
  const { service: s } = run;
  const appId = await holderOf(run);
  const now = await settleIps(run, { serverId: s.server_id!, appId });
  return now === "more" ? step : now === "none" ? fail(run, NO_ADDRESS) : after;
}

async function teamIps(run: Run): Promise<Next> {
  const { service: s } = run;
  if (s.mode === "managed") return addresses(run, "team_ips", "done");
  await holderOf(run);
  return run.data.ports ? addresses(run, "team_ips", "app") : "app";
}

/** The Apps of its team that no service names, and which of them this service asked for and did not hear of. */
export async function lostApp(run: Run) {
  const { service: s, data } = run;
  const t = await readTeam(s.team_id!);
  if (!t) return null;
  const rows = await all("services", { team_id: t.id });
  const unnamed = (t.apps ?? []).filter(
    (a) => !rows.some((r) => r.app_id === a.id),
  );
  const mine = data.apps
    ? unnamed.find((a) => !a.closesAt && !data.apps!.includes(a.id))
    : undefined;
  return { rows, unnamed, mine };
}

async function app(run: Run): Promise<Next> {
  const { service: s, data } = run;
  if (s.app_id) return "limits";
  const seen = await lostApp(run);
  if (!seen) return "user";
  const { rows, unnamed, mine } = seen;
  if (mine) {
    await run.save({
      app_id: mine.id,
      app_name: mine.name,
      url: mine.url,
      server_id: mine.serverId,
    });
    return "limits";
  }
  // Two lost Apps of one team could not be told apart: one at a time.
  const asking = (r: ServiceRow) =>
    r.id !== s.id && !r.app_id && dataOf(r).apps !== undefined;
  if (rows.some(asking)) return SOON;
  data.apps ??= unnamed.map((a) => a.id);
  await run.save();
  const made = await act("apps.provision_template", {
    teamId: s.team_id!,
    templateSlug: s.template_slug!,
    ...(s.variant_slug ? { variantSlug: s.variant_slug } : {}),
    serverId: s.server_id!,
    inputs: JSON.parse(s.inputs_json),
  });
  run.isNew = true;
  await run.save({ app_id: made.id, app_name: made.name, url: made.url });
  return "limits";
}

async function limits(run: Run): Promise<Next> {
  const { service: s } = run;
  if (s.cpu_millis || s.memory_mb)
    await act("apps.configure", {
      appId: s.app_id!,
      resources: resourcesOf(s),
    });
  return "app_ip";
}
async function appIp(run: Run): Promise<Next> {
  await holderOf(run);
  return run.data.ports ? "domain" : addresses(run, "app_ip", "domain");
}

async function domain(run: Run): Promise<Next> {
  const { service: s, data } = run;
  if (!s.domain || data.domain === "added") return "deploy";
  const asked = data.domain === "asked";
  data.domain = "asked" satisfies JobData["domain"];
  if (!asked) await run.save();
  try {
    await act("domains.write", {
      op: "add",
      appId: s.app_id!,
      name: s.domain,
      certProvider: "letsencrypt",
    });
  } catch (e) {
    if (!(e instanceof Refused) || e.unclear) throw e;
    // shortcut: a no after a lost answer reads as "already added"; the day the worker may read domains, look instead.
    if (!asked)
      return fail(
        run,
        problem(
          "invalid_value",
          "billing",
          `The domain ${s.domain} cannot be used: ${e.message}`,
        ),
      );
  }
  data.domain = "added";
  return "deploy";
}

async function deploy(run: Run): Promise<Next> {
  const { service: s, data } = run;
  if (data.deployment) return "wait";
  // A deployment it has already is the one of a lost answer.
  const last = run.isNew
    ? null
    : (await act("apps.read", { appId: s.app_id! })).latestDeployment;
  data.deployment =
    last?.id ?? (await act("apps.deploy", { appId: s.app_id! })).deploymentId;
  // It takes minutes: there is nothing to look at yet.
  run.set({ step: "wait" });
  return SOON;
}

const NOT_STARTED = (why: string) =>
  problem(
    "unavailable",
    "provider",
    `The app did not start${why}. Look at its last deployment, then try again.`,
  );

async function wait(run: Run): Promise<Next> {
  const { service: s } = run;
  const a = await act("apps.read", { appId: s.app_id! });
  const last = a.latestDeployment?.status;
  if (a.status === "running") {
    run.set({ url: a.url, app_name: a.name });
    return "done";
  }
  const ended = last === "failed" || last === "cancelled";
  if (a.status === "error" || (ended && a.status !== "deploying"))
    return fail(run, NOT_STARTED(""));
  if (Date.now() >= Date.parse(s.deadline_at!))
    return fail(run, NOT_STARTED(" in time"));
  return SOON;
}

async function done(run: Run): Promise<Next> {
  const { service: s, customer, data } = run;
  const cause = data.attempt ?? s.created_at;
  const [told] = await all(
    "callbacks",
    { service_id: s.id, type: "service.ready", created_at: { gte: cause } },
    { limit: 1, columns: ["id"] },
  );
  const ready = { state: "active", ready_at: at() } as const;
  // Told already, its link is the last one sent: another would break it.
  if (!told) {
    const { link } = data;
    if (link === undefined) data.link = customer.activation_expires_at;
    // From here it is a service, even if this run dies and its App then breaks.
    await run.save();
    let activation_url: string | null = null;
    run.user ??= await act("users.read", { userId: customer.user_id! });
    if (run.user && !run.user.activated && !run.user.staff) {
      const integration = await one("integrations", { id: s.integration_id });
      // A dead run sent it already. The billing's own link was in the notice that did not leave.
      const left =
        link !== undefined &&
        link !== customer.activation_expires_at &&
        integration?.activation_by !== "billing";
      // A link that is not sent does not stop the service: staff send it again.
      const sent =
        integration && !left
          ? await sendActivation(customer, integration).catch(() => null)
          : null;
      if (sent?.ok) activation_url = sent.value.url;
    }
    await queueCallback({ ...s, ...ready }, "service.ready", cause, {
      activation_url,
    });
  }
  run.set(ready);
  return run.over();
}

export const CREATE: Steps = {
  user,
  team,
  quota,
  team_ips: teamIps,
  app,
  limits,
  app_ip: appIp,
  domain,
  deploy,
  wait,
  done,
};
