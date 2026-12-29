import type { createTranslator } from "next-intl";
import type { AutoUpdateStatus } from "@/components/settings/updates/auto-update-row";
import type { StrandedExtension } from "@/lib/extensions/compat";
import type { DocsTopic } from "@/lib/docs";
import type { Messages } from "@/lib/i18n/catalog";
import { DEPLO_COMMIT, DEPLO_DEV_BUILD } from "@/lib/version";
import type { RunningUpdate } from "@/components/layout/update-state";
import { shownVersion } from "@/components/settings/deplo-about-dialog";
import type { UpdateStep } from "@/lib/data/update-stops/step";
import type { FleetSummary } from "@/components/settings/updates/fleet-agents";

// Updates keep the product's own name, never the white-label one.
export const PRODUCT = "Deplo";

type HeroWords = ReturnType<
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
  automatic?: AutoUpdateStatus | null;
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

type DevUpdate = {
  sha: string;
  title: string;
  blocked: string | null;
};

type UpdateStop = {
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

/** "1.0.0-rc.8" as people say it: 1.0, and which release candidate. */
export function releaseName(version: string): {
  name: string;
  pre: { kind: "rc" | "canary"; n: string } | null;
} {
  const m = /^v?(\d+\.\d+)\.(\d+)(?:-(rc|canary)\.(\d+))?$/.exec(version);
  if (!m) return { name: version.replace(/^v/, ""), pre: null };
  const [, minor, patch, kind, n] = m;
  return {
    name: patch === "0" ? minor : `${minor}.${patch}`,
    pre: kind ? { kind: kind as "rc" | "canary", n } : null,
  };
}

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

export type Hero = {
  tone: HeroTone;
  /** The short word above the title: what this is about. */
  label: string;
  title: string;
  /** The title is a version's name, not a sentence. */
  named: boolean;
  /** Drawn behind the panel. */
  mark: string;
  line: string;
  docs?: DocsTopic;
};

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
    pending = false,
    commit = DEPLO_COMMIT,
    devBuild = DEPLO_DEV_BUILD,
  }: {
    info: UpdateInfo | null;
    version: string;
    /** Nothing read yet, not even a saved answer. */
    pending?: boolean;
    commit?: string;
    devBuild?: boolean;
    updating: RunningUpdate | null;
    stalled: boolean;
    manual: string | null;
    fleet: FleetSummary;
    error: string | null;
  },
): Hero {
  const product = PRODUCT;
  const shown = shownVersion(version);
  const release = (v: string) => {
    const { name } = releaseName(v);
    return { named: true, title: `${product} ${name}`, mark: name };
  };
  const build = (sha: string) => {
    const mark = sha.slice(0, 7);
    return { named: true, title: t("commit", { sha: mark }), mark };
  };
  const detail = (v: string) => {
    const { pre } = releaseName(v);
    return pre ? t(pre.kind, { n: pre.n }) : "";
  };
  const here = devBuild && commit ? build(commit) : release(version);
  // What is wrong takes the title, over the version it happened to.
  const about = (tone: HeroTone, title: string, line: string): Hero => ({
    tone,
    label: here.title,
    title,
    named: false,
    mark: here.mark,
    line,
  });

  if (updating && stalled)
    return {
      ...about(
        "warn",
        t("stalled"),
        updating.logPath
          ? t("stillOnLog", { product, version: shown, log: updating.logPath })
          : t("stillOn", { product, version: shown }),
      ),
      docs: "upgrade.recovery",
    };
  if (updating) {
    const who = updating.mine
      ? ""
      : updating.actor
        ? `${t("startedBy", { actor: updating.actor })} `
        : `${t("automatic")} `;
    return {
      ...(updating.commit ? build(updating.commit) : release(updating.version)),
      tone: "busy",
      label: t("label.updating"),
      line: `${who}${t(`step.${updating.step}`, { product })}${
        updating.step === "start" ? ` ${t("reloads", { product })}` : ""
      }`,
    };
  }
  if (manual) return about("warn", t("couldNotUpdate", { product }), manual);
  if (pending)
    return { ...here, tone: "busy", label: t("label.checking"), line: "" };
  if (!info || info.error)
    return about(
      "warn",
      t("couldNotCheck"),
      info?.error ?? error ?? t("historyFailed"),
    );
  if (info.dev && !info.dev.blocked)
    return {
      ...build(info.dev.sha),
      tone: "new",
      label: t("label.commit"),
      line: info.dev.title,
    };
  if (info.updateAvailable && info.next) {
    const pre = detail(info.next);
    return {
      ...release(info.next),
      tone: "new",
      label: t("label.new"),
      line:
        info.nextIsStop && info.stop
          ? info.stop.reason
          : `${pre ? `${pre}. ` : ""}${t("takes")}`,
    };
  }
  if (info.dev?.blocked)
    return about(
      "warn",
      t("commitBlocked", { sha: info.dev.sha.slice(0, 7) }),
      info.dev.blocked,
    );
  if (info.stop && !info.stop.waiting && devBuild && !info.devBranch)
    return about("warn", t("devOff"), t("devOffLine", { product }));
  if (info.stop)
    return info.stop.waiting
      ? about("busy", t("gettingReady"), info.stop.reason)
      : about(
          "warn",
          t("cantInstall", { product, version: String(info.latest) }),
          info.stop.reason,
        );
  if (fleet.behind.length > 0) {
    const stuck =
      fleet.pausedBy !== null || fleet.behind.some((s) => s.update?.failed);
    return about(
      stuck ? "warn" : "busy",
      stuck ? t("needsAttention") : t("updatingServers"),
      t("serversOn", {
        done: fleet.total - fleet.behind.length,
        total: fleet.total,
      }),
    );
  }
  const pre = here.mark === releaseName(version).name ? detail(version) : "";
  return {
    ...here,
    tone: "ok",
    label: t("label.ok"),
    line: info.devBranch
      ? devLine(t, info.devBranch, info.devNewest ?? null, commit)
      : !info.canary && version.includes("-")
        ? `${pre ? `${pre}. ` : ""}${t("nextStable")}`
        : pre,
  };
}

// Says what developer mode found on its branch, so "up to date" is not a silent answer.
function devLine(
  t: HeroWords,
  branch: string,
  newest: string | null,
  commit: string,
) {
  if (!newest) return t("devNone", { branch });
  if (newest === commit) return t("devNewest", { branch });
  return t("devNewer", { branch });
}
