import "server-only";

import type { EventName } from "@deplocloud/sdk/manifest";

import { channelsForAlert } from "../data/notifications";
import { instanceFrozen } from "../data/deplo-move/freeze";
import { teamSlugById } from "../data/teams";
import { withTeam } from "../team-path";
import { publicBaseUrl } from "../public-url";
import { mapLimit } from "../utils";
import {
  CHANNEL_TIMEOUT_MS,
  sendToChannel,
  type AlertChannel,
  type AlertMessage,
} from "./channels";
import { isSecondTry, markLost, shouldFire } from "./cooldown";
import {
  instanceAdminTeamIds,
  teamsForInstanceAlerts,
  teamsForServerAlerts,
} from "./server-teams";
import { EVENT_OF } from "../extensions/events";
import type { AlertKey } from "../types/notification";
import type { Localized } from "./text";

export interface Alert extends Localized {
  // Passed in, never read from AsyncLocalStorage: the dispatcher runs detached, where it would answer null.
  teamId: string;
  key: AlertKey;
  path?: string;
  // The app it is about, so push can still reach a member whose role covers only part of the team.
  appId?: string | null;
  dedupe?: { id: string; state: string };
}

let retryDelaysMs = [1_000, 5_000];
export function __setRetryDelaysForTest(ms: number[]): void {
  retryDelaysMs = ms;
}
const TEAMS_AT_ONCE = 8;

// Fire-and-forget sends, so a test can wait for them instead of for a clock.
const inFlight = new Set<Promise<void>>();
function track(p: Promise<void>): void {
  inFlight.add(p);
  void p.finally(() => inFlight.delete(p));
}

export async function __settleAlertsForTest(): Promise<void> {
  while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
}

export function dispatchAlert(alert: Alert): void {
  track(
    dispatchAlertNow(alert).catch((e) =>
      console.error("[deplo] alert dispatch failed:", e),
    ),
  );
}

interface EventIds {
  teamId?: string | null;
  appId?: string | null;
  serverId?: string;
}

// The extensions that subscribe hear of it once, whatever the channels.
function tellExtensions(
  { key, dedupe }: Pick<Alert, "key" | "dedupe">,
  ids: EventIds,
): void {
  const event = EVENT_OF[key];
  if (!event || (dedupe && isSecondTry(key, dedupe.id))) return;
  sendEvent(event, ids);
}

/** An App, or a whole team when no App is named, was suspended, reactivated, set to close, deleted or moved: call it once that is written. */
export function tellStateChanged(teamId: string | null, appId?: string): void {
  sendEvent(appId ? "app.state_changed" : "team.state_changed", {
    teamId,
    appId,
  });
}

function sendEvent(event: EventName, ids: EventIds): void {
  track(
    // Loaded late, as a worker reaches all of lib/data.
    import("../extensions/deliver-event")
      .then(({ deliverEvent }) =>
        deliverEvent(event, {
          teamId: ids.teamId ?? null,
          appId: ids.appId ?? null,
          serverId: ids.serverId ?? null,
        }),
      )
      .catch((e) => console.error("[extensions] an event failed:", e)),
  );
}

const repeated = ({ key, dedupe }: Pick<Alert, "key" | "dedupe">) =>
  !!dedupe && !shouldFire(key, dedupe.id, dedupe.state);

export async function dispatchAlertNow(alert: Alert): Promise<void> {
  if (repeated(alert)) return;
  tellExtensions(alert, alert);
  await sendToTeams([alert.teamId], alert);
}

async function sendToTeams(
  teamIds: string[],
  alert: Omit<Alert, "teamId">,
): Promise<void> {
  const sent: (boolean | null)[] = [];
  await mapLimit(teamIds, TEAMS_AT_ONCE, async (teamId) => {
    sent.push(await sendToTeam({ ...alert, teamId }));
  });
  if (alert.dedupe && sent.includes(false) && !sent.includes(true))
    markLost(alert.key, alert.dedupe.id, alert.dedupe.state);
}

async function sendWithRetries(
  channel: AlertChannel,
  msg: AlertMessage,
): Promise<void> {
  for (let tried = 0; ; tried++) {
    try {
      return await sendToChannel(
        channel,
        msg,
        AbortSignal.timeout(CHANNEL_TIMEOUT_MS),
      );
    } catch (e) {
      if (tried >= retryDelaysMs.length) throw e;
      await new Promise((r) => setTimeout(r, retryDelaysMs[tried]));
    }
  }
}

/** Whether anyone got it; null when the team has no channel for it. */
async function sendToTeam(
  alert: Omit<Alert, "dedupe">,
): Promise<boolean | null> {
  try {
    const channels = await channelsForAlert(alert.teamId, alert.key);
    if (channels.length === 0) return null;

    const base = publicBaseUrl();
    const slug = alert.path && base ? await teamSlugById(alert.teamId) : null;
    const msg = {
      key: alert.key,
      title: alert.title,
      body: alert.body,
      text: alert.text,
      url: alert.path && base ? `${base}${withTeam(alert.path, slug)}` : null,
      ts: new Date().toISOString(),
      appId: alert.appId,
    };
    const results = await Promise.allSettled(
      channels.map((c) => sendWithRetries(c, msg)),
    );
    for (const r of results)
      if (r.status === "rejected")
        console.error("[deplo] alert channel failed:", r.reason);
    return results.some((r) => r.status === "fulfilled");
  } catch (e) {
    console.error("[deplo] alert dispatch failed:", e);
    return false;
  }
}

export function dispatchServerAlert(
  serverId: string,
  alert: Omit<Alert, "teamId">,
): void {
  track(
    dispatchServerAlertNow(serverId, alert).catch((e) =>
      console.error("[deplo] server alert fan-out failed:", e),
    ),
  );
}

export async function dispatchServerAlertNow(
  serverId: string,
  alert: Omit<Alert, "teamId">,
): Promise<void> {
  // Mid-move a server stops answering this Deplo by design (ADR-0035); before the dedupe, so a resume still alerts.
  if (await instanceFrozen()) return;
  if (repeated(alert)) return;
  tellExtensions(alert, { serverId });
  await sendToTeams(await teamsForServerAlerts(serverId), alert);
}

type InstanceAlert = Omit<Alert, "teamId"> & {
  // The server it is about, if any: only the extensions that subscribe read it.
  serverId?: string;
};

export async function dispatchToTeams(
  teamIds: string[],
  { serverId, ...alert }: InstanceAlert,
): Promise<void> {
  if (repeated(alert)) return;
  tellExtensions(alert, { serverId });
  await sendToTeams(teamIds, alert);
}

/** An alert for the instance admins only, on any Deplo: it may name another team and what it runs. */
export function dispatchStaffAlert(alert: Omit<Alert, "teamId">): void {
  track(
    instanceAdminTeamIds()
      .then((teamIds) => dispatchToTeams(teamIds, alert))
      .catch((e) => console.error("[deplo] staff alert fan-out failed:", e)),
  );
}

/** An alert about the instance itself: every team's channels decide, only the staff's with Origin. */
export function dispatchInstanceAlert(alert: InstanceAlert): void {
  track(
    teamsForInstanceAlerts()
      .then((teamIds) => dispatchToTeams(teamIds, alert))
      .catch((e) => console.error("[deplo] instance alert fan-out failed:", e)),
  );
}
