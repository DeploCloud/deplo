import type { createTranslator } from "next-intl";

import type { AutoUpdateStatus } from "@/components/settings/auto-update-row";
import type { StrandedExtension } from "@/lib/extensions/compat";
import type { DocsTopic } from "@/lib/docs";
import type { Messages } from "@/lib/i18n/catalog";
import { DEPLO_COMMIT, DEPLO_DEV_BUILD } from "@/lib/version";
import type { RunningUpdate } from "@/components/layout/update-state";
import { shownVersion } from "./deplo-about-dialog";
import type { FleetSummary } from "./fleet-agents";

// Updates keep the product's own name, never the white-label one.
export const PRODUCT = "Deplo";

export type HeroWords = ReturnType<
  typeof createTranslator<Messages, "platform.updates.hero">
>;

export type UpdateInfo = {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  next: string | null;
  nextIsStop: boolean;
  stop: UpdateStop | null;
  manualUpdate?: string | null;
  automatic?: Pick<
    AutoUpdateStatus,
    "enabled" | "blockedBy" | "timezone"
  > | null;
  publishedAt: string | null;
  checkedAt?: string | null;
  retryAt?: string | null;
  canary: boolean;
  error?: string | null;
  strandedServers?: { id: string; name: string; version: string | null }[];
  strandedExtensions?: StrandedExtension[];
  lastRefusedUpdate?: RefusedUpdate | null;
  dev?: DevUpdate | null;
  devBranch?: string | null;
  devNewest?: string | null;
};

export type DevUpdate = {
  sha: string;
  title: string;
  blocked: string | null;
};

export type UpdateStop = {
  version: string;
  reason: string;
  waiting: boolean;
};

export type RefusedUpdate = {
  version: string | null;
  reason: string;
  at: string | null;
};

export const checkDue = (info: UpdateInfo | null, now = Date.now()) =>
  info !== null && !(Date.parse(info.retryAt ?? "") > now);

export type HeroTone = "ok" | "new" | "busy" | "warn";

// The panel and the fleet read as one answer: the first thing that needs a look wins.
export function heroState(
  t: HeroWords,
  {
    info,
    version,
    updating,
    stalled,
    manual,
    fleet,
    error,
    commit = DEPLO_COMMIT,
    devBuild = DEPLO_DEV_BUILD,
  }: {
    info: UpdateInfo | null;
    version: string;
    commit?: string;
    devBuild?: boolean;
    updating: RunningUpdate | null;
    stalled: boolean;
    manual: string | null;
    fleet: FleetSummary;
    error: string | null;
  },
): { tone: HeroTone; title: string; line: string; docs?: DocsTopic } {
  const product = PRODUCT;
  const shown = shownVersion(version);
  if (updating && stalled)
    return {
      tone: "warn",
      title: t("stalled"),
      docs: "upgrade.recovery",
      line: updating.logPath
        ? t("stillOnLog", { product, version: shown, log: updating.logPath })
        : t("stillOn", { product, version: shown }),
    };
  if (updating) {
    const who = updating.mine
      ? ""
      : updating.actor
        ? `${t("startedBy", { actor: updating.actor })} `
        : `${t("automatic")} `;
    return {
      tone: "busy",
      title: updating.commit
        ? t("building", { commit: updating.commit.slice(0, 7) })
        : t("updatingTo", { version: updating.version }),
      line: `${who}${t("reloads", { product })}`,
    };
  }
  if (manual)
    return {
      tone: "warn",
      title: t("couldNotUpdate", { product }),
      line: manual,
    };
  if (!info || info.error)
    return {
      tone: "warn",
      title: t("couldNotCheck"),
      line: info?.error ?? error ?? t("historyFailed"),
    };
  if (info.dev && !info.dev.blocked)
    return {
      tone: "new",
      title: t("commitAvailable", { sha: info.dev.sha.slice(0, 7) }),
      line: info.dev.title,
    };
  if (info.updateAvailable && info.next)
    return {
      tone: "new",
      title: t("available", { product, version: info.next }),
      line:
        info.nextIsStop && info.stop
          ? info.stop.reason
          : t("youreOn", { version: shown }),
    };
  if (info.dev?.blocked)
    return {
      tone: "warn",
      title: t("commitBlocked", { sha: info.dev.sha.slice(0, 7) }),
      line: info.dev.blocked,
    };
  if (info.stop && !info.stop.waiting && devBuild && !info.devBranch)
    return {
      tone: "warn",
      title: t("devOff"),
      line: t("devOffLine", { product }),
    };
  if (info.stop)
    return info.stop.waiting
      ? {
          tone: "busy",
          title: t("gettingReady"),
          line: info.stop.reason,
        }
      : {
          tone: "warn",
          title: t("cantInstall", { product, version: String(info.latest) }),
          line: info.stop.reason,
        };
  if (fleet.behind.length > 0) {
    const stuck =
      fleet.pausedBy !== null || fleet.behind.some((s) => s.update?.failed);
    return {
      tone: stuck ? "warn" : "busy",
      title: stuck ? t("needsAttention") : t("updatingServers"),
      line: t("serversOn", {
        done: fleet.total - fleet.behind.length,
        total: fleet.total,
      }),
    };
  }
  if (!info.canary && version.includes("-"))
    return {
      tone: "ok",
      title: t("onCanary"),
      line: t("onCanaryLine", { version }),
    };
  return {
    tone: "ok",
    title: t("upToDate", { product }),
    line: info.devBranch
      ? devLine(t, info.devBranch, info.devNewest ?? null, shown, commit)
      : t("youreOn", { version: shown }),
  };
}

// Says what developer mode found on its branch, so "up to date" is not a silent answer.
function devLine(
  t: HeroWords,
  branch: string,
  newest: string | null,
  version: string,
  commit: string,
) {
  if (!newest) return t("devNone", { version, branch });
  if (newest === commit) return t("devNewest", { version, branch });
  return t("devNewer", { version, branch });
}
