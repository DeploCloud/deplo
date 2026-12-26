import { call } from "../shared/host";
import { queueCallback } from "../shared/outbox";
import { type Refusal, refuse } from "../shared/types";
import { holderOf, settleIps } from "./ips";
import {
  addressesOn,
  emptyManaged,
  fits,
  inProgress,
  needOf,
  noRoom,
  sellsOn,
} from "./room";
import {
  act,
  ADDRESS_MISSING,
  askAgain,
  at,
  elsewhere,
  errorOf,
  explained,
  type Next,
  othersIn,
  problem,
  readTeam,
  Refused,
  type Run,
  SOON,
  type Steps,
} from "./run";

/** Past it, a server that never answered is not asked again. */
const GIVE_UP_MS = 10 * 60_000;

const NO_ADDRESS = problem(
  "no_capacity",
  "provider",
  "The new server has no free dedicated IP address. Add one in IP addresses.",
);

/** Writes the move on the service for the job to carry out, or says why not. */
export async function prepareMove(
  run: Run,
  serverId: string,
): Promise<Refusal | null> {
  const { service: s, data } = run;
  if (s.mode !== "app")
    return refuse(
      "only_single_apps",
      "provider",
      "Only a single app moves by itself. Move the apps of a Managed service one by one, from Deplo.",
    ).error;
  if (s.state !== "active")
    return refuse(
      "not_in_this_state",
      "provider",
      "Only an active service can move to another server.",
    ).error;
  const gone = await elsewhere(s);
  if (gone) return gone;
  if (s.server_id === serverId) return null;
  const server = (await call("servers.capacity", {})).find(
    (c) => c.serverId === serverId,
  );
  if (!server)
    return refuse("server_not_found", "provider", "There is no such server.")
      .error;
  const [busy, empty, others] = await Promise.all([
    inProgress(),
    emptyManaged(),
    othersIn(s.team_id!, s),
  ]);
  // The team's whole plan counts on every server it is on.
  const need = { cpu: 0, memory: 0, disk: 0 };
  if (!others.some((o) => o.server_id === serverId))
    for (const sold of [s, ...others]) {
      const { cpu, memory, disk } = needOf(sold);
      need.cpu += cpu;
      need.memory += memory;
      need.disk += disk;
    }
  if (!sellsOn(server) || !fits(server, need, busy, empty))
    return noRoom("The new server has no room for the service.").error;
  try {
    if (!(await addressesOn(serverId, s.ip_kind, s.ip_count, busy)))
      return noRoom(
        "The new server has no IP address for the service. Add one in IP addresses.",
      ).error;
  } catch (e) {
    return askAgain(e).error;
  }
  Object.assign(data, {
    attempt: at(),
    from: s.server_id!,
    to: serverId,
    need,
  });
  run.set({
    job: "move",
    step: "target",
    next_run_at: at(),
    ...errorOf(null),
  });
  return null;
}

/** The App as it is now; null when it is gone, and the next reconcile says so. */
const appOf = async ({ service: s }: Run) =>
  (await readTeam(s.team_id!))?.apps?.find((a) => a.id === s.app_id) ?? null;

const goBack = (run: Run, why: Refusal, step: "back" | "undo"): Next => {
  run.data.why = why;
  return step;
};

const isLate = ({ data }: Run) =>
  Date.now() - Date.parse(data.attempt!) > GIVE_UP_MS;

/** A no ends the move before the App leaves; no answer does it after a while. */
function giveUp(run: Run, e: unknown): { next: Next } {
  if (!(e instanceof Refused) || (e.unclear && !isLate(run))) throw e;
  return { next: goBack(run, explained(e), "undo") };
}

/** An App that opens ports finds its address already there. */
async function target(run: Run): Promise<Next> {
  await holderOf(run);
  if (!run.data.ports) return "app";
  const to = { serverId: run.data.to!, appId: null };
  const now = await settleIps(run, to, { arriving: true }).catch((e) =>
    giveUp(run, e),
  );
  if (typeof now !== "string") return now.next;
  if (now === "none") return goBack(run, NO_ADDRESS, "undo");
  return now === "more" ? "target" : "app";
}

async function app(run: Run): Promise<Next> {
  const { service: s, data } = run;
  const seen = await appOf(run);
  if (!seen) return run.over();
  if (seen.serverId === data.to) return "wait";
  try {
    await act("apps.move_server", { appId: s.app_id!, serverId: data.to! });
  } catch (e) {
    return giveUp(run, e).next;
  }
  return "wait";
}

const working = (status: string) => status === "deploying" || status === "busy";

async function wait(run: Run): Promise<Next> {
  const seen = await appOf(run);
  if (!seen) return run.over();
  if (working(seen.status)) return SOON;
  const failed = problem(
    "unavailable",
    "provider",
    "The app did not start on the new server, so it stays on the old one. Look at its last deployment.",
  );
  // Deplo itself put it back.
  if (seen.serverId !== run.data.to) return goBack(run, failed, "undo");
  return seen.status === "error" ? goBack(run, failed, "back") : "ips";
}

async function settled(run: Run, serverId: string, step: string) {
  const { data } = run;
  run.set({ server_id: serverId });
  const to = { serverId, appId: await holderOf(run) };
  const now = await settleIps(run, to, { short: data.short }).catch((e) => {
    if (e instanceof Refused && e.unclear && isLate(run)) return "none";
    throw e;
  });
  if (now === "done") return null;
  if (now === "more") return step;
  delete data.refused;
  // The App is there already: what was sold stays on, and staff give the address.
  data.short = true;
  return step;
}

async function ips(run: Run): Promise<Next> {
  const seen = await appOf(run);
  if (!seen) return run.over();
  return (await settled(run, seen.serverId, "ips")) ?? "done";
}

const missing = ({ service: s, data }: Run) =>
  data.short && s.ip_kind === "dedicated" ? ADDRESS_MISSING : null;

async function tell(run: Run): Promise<void> {
  const { service: s, data } = run;
  // The generated address of an App follows its server.
  const { url, name } = await act("apps.read", { appId: s.app_id! });
  run.set({ url, app_name: name });
  if (s.server_id !== data.from)
    await queueCallback(s, "service.address_changed", data.attempt!);
}

async function done(run: Run): Promise<Next> {
  await tell(run);
  return run.over(missing(run));
}

async function back(run: Run): Promise<Next> {
  const { service: s, data } = run;
  const seen = await appOf(run);
  if (!seen) return run.over();
  if (seen.serverId === data.from) return "wait_back";
  if (working(seen.status)) return SOON;
  try {
    await act("apps.move_server", { appId: s.app_id!, serverId: data.from! });
  } catch (e) {
    if (!(e instanceof Refused) || e.unclear) throw e;
    return "undo";
  }
  return "wait_back";
}

async function waitBack(run: Run): Promise<Next> {
  const seen = await appOf(run);
  if (!seen) return run.over();
  return working(seen.status) ? SOON : "undo";
}

/** The service keeps the server its App is on, whichever that is. */
async function undo(run: Run): Promise<Next> {
  const seen = await appOf(run);
  if (!seen) return run.over();
  if (working(seen.status)) return SOON;
  const more = await settled(run, seen.serverId, "undo");
  if (more !== null) return more;
  await tell(run);
  return run.over(run.data.why ?? missing(run));
}

export const MOVE: Steps = {
  target,
  app,
  wait,
  ips,
  done,
  back,
  wait_back: waitBack,
  undo,
};
