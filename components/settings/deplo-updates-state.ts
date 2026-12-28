import type { createTranslator } from "next-intl";

import type { AutoUpdateStatus } from "@/components/settings/auto-update-row";
import type { StrandedExtension } from "@/lib/extensions/compat";
import type { DocsTopic } from "@/lib/docs";
import type { Messages } from "@/lib/i18n/catalog";
import { DEPLO_COMMIT, DEPLO_DEV_BUILD } from "@/lib/version";
import type { RunningUpdate } from "@/components/layout/update-state";
import { shownVersion } from "./deplo-about-dialog";
import type { UpdateStep } from "@/lib/data/update-stops/step";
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
  step: UpdateStep | null;
};

export const checkDue = (info: UpdateInfo | null, now = Date.now()) =>
  info !== null && !(Date.parse(info.retryAt ?? "") > now);

/** How far around the globe the update is: a stop of the route, or `GLOBE_DONE`. */
export type GlobeState = { at: number; failed?: boolean };
export const GLOBE_REST: GlobeState = { at: -1 };
const GLOBE_SERVERS = 5;
export const GLOBE_DONE = 6;

const RELEASE_STEPS = ["check", "backup", "download", "restart", "start"];
const COMMIT_STEPS = ["build", "check", "backup", "restart", "start"];
// Where each step starts, as a share of the whole update: measured on real ones.
const STEP_STARTS: Record<string, Partial<Record<UpdateStep, number>>> = {
  commit: { build: 0, check: 0.68, backup: 0.72, restart: 0.77, start: 0.8 },
  release: {
    check: 0,
    backup: 0.08,
    download: 0.14,
    restart: 0.6,
    start: 0.65,
  },
};

/** The step under way says between which two marks the update is, the time gone by where in between. */
export function updateProgress(
  run: Pick<RunningUpdate, "commit" | "step" | "startedAt" | "typicalSeconds">,
  now: number,
): { percent: number; secondsLeft: number } {
  const starts = Object.values(STEP_STARTS[run.commit ? "commit" : "release"]);
  const at = Math.max(0, stopOf(run.step, !!run.commit));
  const gone = (now - run.startedAt) / 1000 / run.typicalSeconds;
  const share = Math.min(starts[at + 1] ?? 0.99, Math.max(starts[at], gone, 0));
  return {
    percent: Math.floor(share * 100),
    secondsLeft: Math.round((1 - share) * run.typicalSeconds),
  };
}

const stopOf = (step: UpdateStep, commit: boolean) =>
  (commit ? COMMIT_STEPS : RELEASE_STEPS).indexOf(step);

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
): {
  tone: HeroTone;
  title: string;
  line: string;
  docs?: DocsTopic;
  globe?: GlobeState;
} {
  const product = PRODUCT;
  const shown = shownVersion(version);
  const refusedAt = info?.lastRefusedUpdate?.step;
  // An offer after a failed try keeps showing where that one stopped.
  const offer = refusedAt
    ? { globe: { at: stopOf(refusedAt, !!info?.devBranch), failed: true } }
    : {};
  if (updating && stalled)
    return {
      tone: "warn",
      title: t("stalled"),
      docs: "upgrade.recovery",
      globe: { at: stopOf(updating.step, !!updating.commit), failed: true },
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
      title: t("updatingTo", {
        target: updating.commit?.slice(0, 7) ?? `v${updating.version}`,
      }),
      line: `${who}${t(`step.${updating.step}`, { product })}${
        updating.step === "start" ? ` ${t("reloads", { product })}` : ""
      }`,
      globe: { at: stopOf(updating.step, !!updating.commit) },
    };
  }
  if (manual)
    return {
      tone: "warn",
      title: t("couldNotUpdate", { product }),
      line: manual,
      globe: { at: 0, failed: true },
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
      ...offer,
    };
  if (info.updateAvailable && info.next)
    return {
      tone: "new",
      title: t("available", { product, version: info.next }),
      line:
        info.nextIsStop && info.stop
          ? info.stop.reason
          : t("youreOn", { version: shown }),
      ...offer,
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
      globe: { at: GLOBE_SERVERS, ...(stuck && { failed: true }) },
    };
  }
  if (!info.canary && version.includes("-"))
    return {
      tone: "ok",
      title: t("onCanary"),
      line: t("onCanaryLine", { version }),
      globe: { at: GLOBE_DONE },
    };
  return {
    tone: "ok",
    title: t("upToDate", { product }),
    line: info.devBranch
      ? devLine(t, info.devBranch, info.devNewest ?? null, shown, commit)
      : t("youreOn", { version: shown }),
    globe: { at: GLOBE_DONE },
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
