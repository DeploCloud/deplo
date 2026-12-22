import "server-only";

import { channelsForAlert } from "../data/notifications";
import { instanceFrozen } from "../data/deplo-move/freeze";
import { teamSlugById } from "../data/teams";
import { withTeam } from "../team-path";
import { publicBaseUrl } from "../public-url";
import { CHANNEL_TIMEOUT_MS, sendToChannel } from "./channels";
import { shouldFire } from "./cooldown";
import { allTeamIds, teamsForServerAlerts } from "./server-teams";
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

export { CHANNEL_TIMEOUT_MS };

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

export async function dispatchAlertNow(alert: Alert): Promise<void> {
  try {
    if (
      alert.dedupe &&
      !shouldFire(alert.key, alert.dedupe.id, alert.dedupe.state)
    )
      return;
    const channels = await channelsForAlert(alert.teamId, alert.key);
    if (channels.length === 0) return;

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
      channels.map((c) =>
        sendToChannel(c, msg, AbortSignal.timeout(CHANNEL_TIMEOUT_MS)),
      ),
    );
    for (const r of results)
      if (r.status === "rejected")
        console.error("[deplo] alert channel failed:", r.reason);
  } catch (e) {
    console.error("[deplo] alert dispatch failed:", e);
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
  if (
    alert.dedupe &&
    !shouldFire(alert.key, alert.dedupe.id, alert.dedupe.state)
  )
    return;
  for (const teamId of await teamsForServerAlerts(serverId))
    await dispatchAlertNow({ ...alert, teamId, dedupe: undefined });
}

export async function dispatchToTeams(
  teamIds: string[],
  alert: Omit<Alert, "teamId">,
): Promise<void> {
  if (
    alert.dedupe &&
    !shouldFire(alert.key, alert.dedupe.id, alert.dedupe.state)
  )
    return;
  try {
    for (const teamId of teamIds)
      await dispatchAlertNow({ ...alert, teamId, dedupe: undefined });
  } catch (e) {
    console.error("[deplo] alert fan-out failed:", e);
  }
}

/** An alert about the instance itself: every team's channels decide. */
export function dispatchInstanceAlert(alert: Omit<Alert, "teamId">): void {
  track(
    allTeamIds()
      .then((teamIds) => dispatchToTeams(teamIds, alert))
      .catch((e) => console.error("[deplo] instance alert fan-out failed:", e)),
  );
}
