import { builder } from "../builder";
import { pageArgs, pageOf } from "../paging";
import { AgentUpdateRef } from "./server/server-ref";
import {
  strandedByPanelUpdate,
  type StrandedServer,
} from "@/lib/data/servers/stranded-servers";
import { extensionsStoppedByUpdate } from "@/lib/extensions/compat";
import { StrandedExtensionRef } from "./extensions";
import {
  fleetAgentStatus,
  type FleetAgentStatus,
} from "@/lib/data/servers/agent-rollout";
import {
  lastRefusedUpdate,
  type RefusedUpdate,
} from "@/lib/data/update-stops/refused";
import { UPDATE_STEPS } from "@/lib/data/update-stops/step";
import {
  applyDeploUpdate,
  listDeploReleases,
  readUpdateInfo,
  refreshUpdateInfo,
  type DeploRelease,
  type DeploUpdateStarted,
  type DevUpdate,
  type UpdateInfo,
  type UpdateStopInfo,
} from "@/lib/data/updates";
import {
  readDeveloperMode,
  setDeveloperMode,
  setDeveloperModeBranch,
  type DeveloperMode,
} from "@/lib/data/developer-mode/settings";
import {
  listUpdateLog,
  runningDeploUpdate,
  type RunningDeploUpdate,
  type UpdateLogEntry,
} from "@/lib/data/updates/log";
import {
  adoptAutoUpdateTimezone,
  postponeAutoUpdate,
  readAutoUpdateStatus,
  setAutoUpdates,
  type AutoUpdateStatus,
} from "@/lib/data/updates/auto";
import { setCanaryReleases } from "@/lib/data/updates/release-channel";
import { bareVersion } from "@/lib/version";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { currentLocale } from "@/lib/i18n/request-locale";

const StrandedServerRef = builder
  .objectRef<StrandedServer>("StrandedServer")
  .implement({
    description:
      "An offline server whose agent the offered Deplo version would refuse.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      version: t.exposeString("version", { nullable: true }),
    }),
  });

const UpdateStopRef = builder
  .objectRef<UpdateStopInfo>("UpdateStop")
  .implement({
    description:
      "A release this instance must install, and whose conditions it must meet, before it can update past it (ADR-0041).",
    fields: (t) => ({
      version: t.exposeString("version"),
      reason: t.string({
        description:
          "One plain sentence saying why Update offers what it does.",
        resolve: (r) => localizeErrorText(currentLocale(), r.reason),
      }),
      waiting: t.exposeBoolean("waiting", {
        description:
          "This instance runs the stop and its conditions do not hold yet, so Update offers nothing until they do.",
      }),
    }),
  });

const UpdateStepEnum = builder.enumType("DeploUpdateStep", {
  description:
    "What an update of Deplo is doing. A release goes check, backup, download, restart, start; developer mode's commit goes build, check, backup, restart, start.",
  values: UPDATE_STEPS,
});

const RefusedUpdateRef = builder
  .objectRef<RefusedUpdate>("RefusedUpdate")
  .implement({
    description:
      "An update that did not start, so the installer put the previous version back (ADR-0041).",
    fields: (t) => ({
      version: t.exposeString("version", {
        nullable: true,
        description:
          "The version that was rolled back, `v`-prefixed. Null when the installer could not tell.",
      }),
      reason: t.string({
        description:
          "One plain sentence: the update stop to install first, or that the new version did not start.",
        resolve: (r) => localizeErrorText(currentLocale(), r.reason),
      }),
      at: t.exposeString("at", {
        nullable: true,
        description: "When the installer rolled it back (ISO 8601, UTC).",
      }),
      step: t.field({
        type: UpdateStepEnum,
        nullable: true,
        description:
          "The step it stopped at. Null when the installer did not say.",
        resolve: (r) => r.step,
      }),
    }),
  });

const AutoUpdateBlockEnum = builder.enumType("AutoUpdateBlock", {
  description:
    "Why the automatic updates are paused. The admin's choice is kept and comes back when this goes.",
  values: {
    provider: {
      description:
        "DEPLO_AUTO_UPDATE=off on this install: whoever runs it manages updates.",
    },
    canary: {
      description:
        "Canary versions and developer mode's commits install only by hand, until an admin takes the risk with `setAutoUpdates(prerelease:)`.",
    },
    host: {
      description:
        "The machine Deplo runs on is not one of its servers, so it cannot update itself.",
    },
  } as const,
});

const TimezoneSourceEnum = builder.enumType("AutoUpdateTimezoneSource", {
  description: "Where the automatic updates' timezone comes from.",
  values: {
    set: { description: "An instance admin picked it." },
    server: { description: "The machine Deplo runs on." },
    default: {
      description: "UTC: the machine reports UTC and nobody picked one.",
    },
  } as const,
});

const AutoUpdateStatusRef = builder
  .objectRef<AutoUpdateStatus>("AutoUpdateStatus")
  .implement({
    description:
      "Deplo installs new stable versions by itself, at night, when nothing is running. With `prerelease`, canary versions and commits too, as soon as they are out.",
    fields: (t) => ({
      enabled: t.exposeBoolean("enabled", {
        description: "The admin's switch. On by default.",
      }),
      blockedBy: t.field({
        type: AutoUpdateBlockEnum,
        nullable: true,
        resolve: (s) => s.blockedBy,
      }),
      prerelease: t.exposeBoolean("prerelease", {
        description:
          "An admin took the risk: on the canary channel, canary versions and developer mode's commits install as soon as nothing is running, day or night.",
      }),
      hour: t.exposeInt("hour", {
        description:
          "The first of the three hourly checks, 0-23, in `timezone`.",
      }),
      timezone: t.exposeString("timezone"),
      timezoneSource: t.field({
        type: TimezoneSourceEnum,
        resolve: (s) => s.timezoneSource,
      }),
      installsAt: t.exposeString("installsAt", {
        nullable: true,
        description:
          "When `UpdateInfo.next`, or `UpdateInfo.dev` with `prerelease`, installs itself (ISO 8601). Null with nothing waiting, or with a version an admin has to install.",
      }),
      nextCheckAt: t.exposeString("nextCheckAt", {
        nullable: true,
        description:
          "The next hourly check (ISO 8601). Null with `prerelease`, which has no schedule.",
      }),
      heldReason: t.exposeString("heldReason", {
        nullable: true,
        description:
          "Why `UpdateInfo.next` waits for an admin: its own manual step, or nights it did not take.",
      }),
      postponedUntil: t.exposeString("postponedUntil", { nullable: true }),
      postponedBy: t.exposeString("postponedBy", { nullable: true }),
      postponedTimes: t.exposeInt("postponedTimes", {
        description: "How often the waiting version has been postponed.",
      }),
    }),
  });

const DevUpdateRef = builder.objectRef<DevUpdate>("DevUpdate").implement({
  description:
    "A commit developer mode offers: its lint run passed, and the server agent on Deplo's machine builds it.",
  fields: (t) => ({
    sha: t.exposeString("sha"),
    title: t.exposeString("title"),
    message: t.exposeString("message"),
    at: t.exposeString("at", { description: "When the commit was made." }),
    version: t.exposeString("version", {
      nullable: true,
      description:
        "package.json's version at that commit, which it installs as.",
    }),
    blocked: t.string({
      nullable: true,
      description: "Why Update cannot install it yet. Null when it can.",
      resolve: (r) =>
        r.blocked && localizeErrorText(currentLocale(), r.blocked),
    }),
  }),
});

const DeveloperModeRef = builder
  .objectRef<DeveloperMode>("DeveloperMode")
  .implement({
    description:
      "Developer mode: Updates also offers the newest commits of a branch that pass lint and CI.",
    fields: (t) => ({
      enabled: t.exposeBoolean("enabled"),
      unlocked: t.exposeBoolean("unlocked", {
        description:
          "It was turned on since the instance left the stable channel, whether or not it is on now.",
      }),
      branch: t.exposeString("branch"),
    }),
  });

const UpdateInfoRef = builder.objectRef<UpdateInfo>("UpdateInfo").implement({
  description:
    "Result of checking the upstream GitHub repository for a newer Deplo release.",
  fields: (t) => ({
    current: t.exposeString("current"),
    latest: t.exposeString("latest", {
      nullable: true,
      description:
        "The newest release on this instance's channel. Update may install an update stop before it: see `next`.",
    }),
    updateAvailable: t.exposeBoolean("updateAvailable", {
      description: "Update installs something now: `next` is set.",
    }),
    next: t.exposeString("next", {
      nullable: true,
      description:
        "The version Update installs: `latest`, or the update stop this instance has to pass first. Null when there is nothing to install.",
    }),
    nextIsStop: t.exposeBoolean("nextIsStop", {
      description: "`next` is an update stop on the way to `latest`.",
    }),
    stop: t.field({
      type: UpdateStopRef,
      nullable: true,
      description:
        "The update stop between this instance and `latest`, while it has not passed it. Before any newer release requires it, this release itself while it is a stop not passed yet.",
      resolve: (info) => info.stop,
    }),
    securityFix: t.exposeString("securityFix", {
      nullable: true,
      description:
        "The release that fixes a known security flaw this instance has, as the newest release declares it. Null when this instance has none.",
    }),
    manualUpdate: t.exposeString("manualUpdate", {
      nullable: true,
      description:
        "Why `next` has to be installed by hand, in that release's own words. Null when nothing needs reading first.",
    }),
    url: t.exposeString("url", { nullable: true }),
    name: t.exposeString("name", { nullable: true }),
    publishedAt: t.exposeString("publishedAt", { nullable: true }),
    checkedAt: t.exposeString("checkedAt"),
    retryAt: t.exposeString("retryAt", {
      nullable: true,
      description:
        "When Check now may ask GitHub again: a minute after the last answer, or when GitHub's limit resets.",
    }),
    canary: t.exposeBoolean("canary", {
      description:
        "Whether canary (pre-release) versions count as updates. Off: only stable releases do.",
    }),
    error: t.string({
      nullable: true,
      resolve: (r) => r.error && localizeErrorText(currentLocale(), r.error),
    }),
    dev: t.field({
      type: DevUpdateRef,
      nullable: true,
      description:
        "Developer mode's newest commit past this build, when it is newer than `next`. `updateDeplo(commit:)` installs it.",
      resolve: (info) => info.dev,
    }),
    devBranch: t.exposeString("devBranch", {
      nullable: true,
      description: "The branch developer mode follows. Null while it is off.",
    }),
    devNewest: t.exposeString("devNewest", {
      nullable: true,
      description:
        "The newest commit of `devBranch` whose lint passed, installed or not.",
    }),
    strandedServers: t.field({
      type: [StrandedServerRef],
      authScopes: { instanceAdmin: true },
      description:
        "Offline servers whose agent is older than the minimum the `next` Deplo supports. They cannot update while offline, so they stay unusable until they come back and their agent updates. Empty when there is no update or the release does not say.",
      resolve: (info) =>
        info.next ? strandedByPanelUpdate(bareVersion(info.next)) : [],
    }),
    strandedExtensions: t.field({
      type: [StrandedExtensionRef],
      authScopes: { instanceAdmin: true },
      description:
        "Working extensions the `next` Deplo cannot run: they stop after the update and keep their data. They never hold it back. Empty when there is no update.",
      resolve: (info) =>
        info.next ? extensionsStoppedByUpdate(bareVersion(info.next)) : [],
    }),
    automatic: t.field({
      type: AutoUpdateStatusRef,
      authScopes: { instanceAdmin: true },
      description: "The automatic updates, and when `next` installs itself.",
      resolve: (info) => readAutoUpdateStatus(info),
    }),
    lastRefusedUpdate: t.field({
      type: RefusedUpdateRef,
      nullable: true,
      authScopes: { instanceAdmin: true },
      description:
        "The last update the installer rolled back, and why. Null once an update succeeds.",
      resolve: () => lastRefusedUpdate(),
    }),
  }),
});

const DeploReleaseRef = builder
  .objectRef<DeploRelease>("DeploRelease")
  .implement({
    description: "One published release of Deplo, as the changelog renders it.",
    fields: (t) => ({
      tag: t.exposeString("tag"),
      name: t.exposeString("name"),
      url: t.exposeString("url"),
      publishedAt: t.exposeString("publishedAt", { nullable: true }),
      body: t.exposeString("body"),
      prerelease: t.exposeBoolean("prerelease"),
      dev: t.exposeBoolean("dev", {
        description: "A commit developer mode offers, not a release.",
      }),
      current: t.exposeBoolean("current"),
      available: t.exposeBoolean("available", {
        description:
          "Newer than the running version and no newer than `updateInfo.next`, so Update brings it in.",
      }),
    }),
  });

const ChangelogRef = builder
  .objectRef<{ releases: DeploRelease[]; error?: string }>("DeploChangelog")
  .implement({
    description: "Deplo's published releases, newest first.",
    fields: (t) => ({
      releases: t.field({
        type: [DeploReleaseRef],
        resolve: (c) => c.releases,
      }),
      error: t.string({
        nullable: true,
        resolve: (r) => r.error && localizeErrorText(currentLocale(), r.error),
      }),
    }),
  });

const AgentReachEnum = builder.enumType("AgentReach", {
  description: "What this Deplo can do with a server agent.",
  values: {
    usable: { description: "It talks to it." },
    updatable: {
      description:
        "It refuses it until it updates, which Deplo does on its own.",
    },
    unlinked: {
      description:
        "The server enrolled but has not connected to Deplo yet, so nothing reaches it. It comes back by itself once it connects.",
    },
    reinstall: {
      description:
        "The server can never connect: its server agent is too old to, or it was left behind at an update stop on a version Deplo never read. Only reinstalling its server agent brings it back.",
    },
  } as const,
});

const FleetAgentRef = builder
  .objectRef<FleetAgentStatus["behind"][number]>("FleetAgent")
  .implement({
    description: "One server whose agent is older than the fleet version.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      version: t.exposeString("version", { nullable: true }),
      usable: t.exposeBoolean("usable", {
        description:
          "False when the server agent is older than `FleetAgents.minimum`, or the server has not connected to Deplo yet or never can: it refuses everything meanwhile.",
      }),
      reach: t.field({
        type: AgentReachEnum,
        description:
          "What brings it back: an update from Deplo, the server connecting, or only a reinstall.",
        resolve: (a) => a.reach,
      }),
      update: t.field({
        type: AgentUpdateRef,
        nullable: true,
        resolve: (a) => a.update,
      }),
    }),
  });

const FleetAgentsRef = builder
  .objectRef<FleetAgentStatus>("FleetAgents")
  .implement({
    description:
      "How far the server agents are from the server agent this Deplo is pinned to. Deplo updates every server that is behind on its own, so `behind` is what it has not carried yet.",
    fields: (t) => ({
      expected: t.exposeString("expected", {
        description: "The server agent version this Deplo installs everywhere.",
      }),
      minimum: t.exposeString("minimum", {
        description:
          "The oldest agent this Deplo still talks to. Older is unusable until it updates.",
      }),
      total: t.exposeInt("total"),
      behind: t.field({ type: [FleetAgentRef], resolve: (f) => f.behind }),
      updating: t.exposeBoolean("updating", {
        description:
          "Deplo is still working on it: some server behind `expected` has not used up its 24 hours of retries.",
      }),
      pausedBy: t.exposeString("pausedBy", {
        nullable: true,
        description:
          "The server that took a new agent and did not come back on it. Every other update waits until it recovers.",
      }),
    }),
  });

const UpdateTriggerEnum = builder.enumType("DeploUpdateTrigger", {
  description: "What started an update of Deplo.",
  values: {
    button: { description: "An instance admin clicked Update." },
    automatic: { description: "Deplo installed it on its own schedule." },
    host: {
      description:
        "The installer ran on the machine Deplo runs on, outside the panel.",
    },
  } as const,
});

const UpdateOutcomeEnum = builder.enumType("DeploUpdateOutcome", {
  description: "How an update of Deplo ended.",
  values: {
    running: { description: "Started, and Deplo has not restarted yet." },
    skipped: {
      description:
        "An automatic check found work a restart would break, and waited.",
    },
    postponed: { description: "An instance admin skipped a night." },
    held: {
      description:
        "The automatic updates stopped on this version: it has to be installed by hand.",
    },
    updated: { description: "Deplo came back on the new version." },
    rolled_back: {
      description:
        "The new version did not start, so the installer put the previous one back.",
    },
    failed: {
      description: "The update never started, or never finished.",
    },
  } as const,
});

const UpdateLogEntryRef = builder
  .objectRef<UpdateLogEntry>("DeploUpdateLogEntry")
  .implement({
    description: "One update of Deplo itself, however it was started.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      trigger: t.field({
        type: UpdateTriggerEnum,
        resolve: (e) => e.trigger,
      }),
      outcome: t.field({
        type: UpdateOutcomeEnum,
        resolve: (e) => e.outcome,
      }),
      fromVersion: t.exposeString("fromVersion"),
      toVersion: t.exposeString("toVersion"),
      actor: t.exposeString("actor", {
        nullable: true,
        description: "Who clicked Update. Null when no person did.",
      }),
      reason: t.string({
        nullable: true,
        description: "Why it rolled back or failed, in one plain sentence.",
        resolve: (r) =>
          r.reason && localizeErrorText(currentLocale(), r.reason),
      }),
      at: t.exposeString("at", { description: "When it started (ISO 8601)." }),
      finishedAt: t.exposeString("finishedAt", { nullable: true }),
    }),
  });

const RunningUpdateRef = builder
  .objectRef<RunningDeploUpdate>("RunningDeploUpdate")
  .implement({
    description:
      "The update of Deplo under way. It ends when the new version boots, or when the old one comes back.",
    fields: (t) => ({
      version: t.exposeString("version"),
      commit: t.exposeString("commit", {
        nullable: true,
        description: "Developer mode's commit being built, abbreviated.",
      }),
      logPath: t.exposeString("logPath", { nullable: true }),
      actor: t.exposeString("actor", {
        nullable: true,
        description: "Who clicked Update; null for the automatic updates.",
      }),
      mine: t.exposeBoolean("mine", {
        description: "Started by the signed-in user.",
      }),
      stalled: t.exposeBoolean("stalled", {
        description:
          "Running well past the time it takes, so Update is offered again.",
      }),
      step: t.field({ type: UpdateStepEnum, resolve: (r) => r.step }),
      elapsedSeconds: t.exposeInt("elapsedSeconds"),
      typicalSeconds: t.exposeInt("typicalSeconds", {
        description: "How long the last updates of this kind took here.",
      }),
    }),
  });

builder.queryFields((t) => ({
  runningDeploUpdate: t.field({
    type: RunningUpdateRef,
    nullable: true,
    authScopes: { instanceAdmin: true },
    description:
      "The update of Deplo under way, or null. A second update is refused until it ends or stalls.",
    resolve: () => runningDeploUpdate(),
  }),
  deploUpdateLog: t.field({
    type: [UpdateLogEntryRef],
    authScopes: { instanceAdmin: true },
    description:
      "Every update of Deplo in the last 90 days, newest first: who or what started it and how it ended.",
    args: pageArgs,
    resolve: async (_r, a) => pageOf(await listUpdateLog(), a),
  }),
  fleetAgents: t.field({
    type: FleetAgentsRef,
    authScopes: { instanceAdmin: true },
    description:
      "The fleet's agent versions, and whether Deplo is still rolling an update out to them.",
    resolve: () => fleetAgentStatus(),
  }),
  updateInfo: t.field({
    type: UpdateInfoRef,
    authScopes: { instanceAdmin: true },
    description:
      "Check the upstream repository for a newer Deplo release; cached for an hour.",
    resolve: () => readUpdateInfo(),
  }),
  deploChangelog: t.field({
    type: ChangelogRef,
    authScopes: { instanceAdmin: true },
    description:
      "Deplo's published releases with their notes, newest first; canaries only while `updateInfo.canary` is on (or the one running). Cached for an hour and refreshed by checkForUpdates.",
    resolve: () => listDeploReleases(),
  }),
  developerMode: t.field({
    description: "Beta: developer mode and the branch it follows.",
    type: DeveloperModeRef,
    authScopes: { instanceAdmin: true },
    resolve: () => readDeveloperMode(),
  }),
}));

const UpdateStartedRef = builder
  .objectRef<DeploUpdateStarted>("DeploUpdateStarted")
  .implement({
    description:
      "An update the host has STARTED. Deplo restarts as it lands, so there is no completion to report here.",
    fields: (t) => ({
      version: t.exposeString("version"),
      logPath: t.exposeString("logPath"),
    }),
  });

builder.mutationFields((t) => ({
  updateDeplo: t.field({
    type: UpdateStartedRef,
    authScopes: { instanceAdmin: true },
    description:
      "Update this instance to `updateInfo.next`: the newest release, or the update stop it has to pass first. The server agent on the machine Deplo runs on re-runs the installer.",
    args: {
      commit: t.arg.string({
        description:
          "Install `updateInfo.dev` instead: its full SHA. The server agent builds it first.",
      }),
    },
    resolve: (_r, { commit }) => applyDeploUpdate(commit ?? undefined),
  }),
  setDeveloperMode: t.field({
    type: DeveloperModeRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: Turn developer mode on or off. On needs Canary releases on.",
    args: { enabled: t.arg.boolean({ required: true }) },
    resolve: (_r, { enabled }) => setDeveloperMode(enabled),
  }),
  setDeveloperModeBranch: t.field({
    type: DeveloperModeRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: The branch whose commits developer mode offers. It has to exist on GitHub.",
    args: { branch: t.arg.string({ required: true }) },
    resolve: (_r, { branch }) => setDeveloperModeBranch(branch),
  }),
  setAutoUpdates: t.field({
    type: UpdateInfoRef,
    authScopes: { instanceAdmin: true },
    description:
      "Turn the automatic updates on or off, or move their three hourly checks. Omitted arguments keep their value; an empty `timezone` follows the machine's own again.",
    args: {
      enabled: t.arg.boolean(),
      prerelease: t.arg.boolean({
        description:
          "Install canary versions and developer mode's commits automatically too. At your own risk: one can break the existing configuration. True needs the canary channel; back on stable it goes off.",
      }),
      hour: t.arg.int({ description: "0-23, the first check." }),
      timezone: t.arg.string({
        description: 'An IANA zone, like "Europe/Rome".',
      }),
    },
    resolve: (_r, args) => setAutoUpdates(args),
  }),
  setCanaryReleases: t.field({
    type: UpdateInfoRef,
    authScopes: { instanceAdmin: true },
    description:
      "Offer canary (pre-release) versions of Deplo as updates. Installs nothing; off also turns off developer mode.",
    args: { enabled: t.arg.boolean({ required: true }) },
    resolve: async (_r, { enabled }) => {
      await setCanaryReleases(enabled);
      return readUpdateInfo();
    },
  }),
  postponeAutoUpdate: t.field({
    type: UpdateInfoRef,
    authScopes: { instanceAdmin: true },
    description:
      "Skip the next night of automatic updates, or the one after a night already skipped. Recorded in the update log.",
    resolve: () => postponeAutoUpdate(),
  }),
  adoptAutoUpdateTimezone: t.field({
    type: UpdateInfoRef,
    authScopes: { instanceAdmin: true },
    description:
      "Offer the admin's own timezone for a machine that reports UTC. Changes nothing once a timezone is set or the machine names one.",
    args: { timezone: t.arg.string({ required: true }) },
    resolve: (_r, { timezone }) => adoptAutoUpdateTimezone(timezone),
  }),
  checkForUpdates: t.field({
    type: UpdateInfoRef,
    authScopes: { instanceAdmin: true },
    description:
      "Re-run the upstream release check ignoring the cache, and expire the changelog beside it.",
    resolve: () => refreshUpdateInfo(),
  }),
}));
