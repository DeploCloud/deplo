import type { createTranslator } from "next-intl";

import type { AgentUpdateDTO } from "@/lib/data/servers/agent-update-state";
import type { Messages } from "@/lib/i18n/catalog";
import type { AgentReach } from "@/lib/version";

// servers.agentUpdate, from useTranslations or getTranslations.
export type AgentUpdateWords = ReturnType<
  typeof createTranslator<Messages, "servers.agentUpdate">
>;

/** One line for where a server's agent update stands; null when there is nothing to say. */
export function agentUpdateText(
  t: AgentUpdateWords,
  update: AgentUpdateDTO | null,
  reach: AgentReach,
  now: number = Date.now(),
): string | null {
  // It never reaches this Deplo (ADR-0041): nothing Deplo does updates it.
  if (reach === "reinstall") return t("reinstall");
  if (reach === "unlinked") return t("unlinked");
  const line = (state: string) =>
    reach === "usable" ? state : t("unusable", { state });
  if (!update) return reach === "usable" ? null : line(t("updating"));
  if (update.running) return line(t("running"));
  if (update.failure === "no_return") return line(t("noReturn"));
  if (update.gaveUp) return line(t("gaveUp"));
  const left = update.nextRetryAt ? Date.parse(update.nextRetryAt) - now : 0;
  const when =
    left <= 0
      ? t("retryingNow")
      : t("retryingIn", { minutes: Math.ceil(left / 60_000) });
  return line(
    update.failure === "busy" ? t("busy", { when }) : t("failed", { when }),
  );
}

type Unusable = Exclude<AgentReach, "usable">;

const UNTIL: Record<Unusable, string> = {
  updatable: "u",
  reinstall: "r",
  unlinked: "n",
};

/** The admin banner's line for the servers this Deplo refuses. */
export function unusableAgentsMessage(
  t: AgentUpdateWords,
  servers: { name: string; reach: Unusable }[],
): string {
  if (servers.length === 1) {
    const [s] = servers;
    return t(`banner.one.${s.reach}`, { name: s.name });
  }
  const reaches = (["updatable", "reinstall", "unlinked"] as const).filter(
    (r) => servers.some((s) => s.reach === r),
  );
  if (reaches.length === 1 && reaches[0] === "unlinked")
    return t("banner.manyUnlinked", { count: servers.length });
  return t("banner.many", {
    count: servers.length,
    until: reaches.map((r) => UNTIL[r]).join(""),
  });
}
