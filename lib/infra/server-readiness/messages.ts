import { currentLocale } from "../../i18n/request-locale";
import {
  translateError,
  type ErrorKey,
  type ErrorParams,
} from "../../i18n/user-error";

type Key = ErrorKey extends infer K
  ? K extends `servers.readiness.${infer Rest}`
    ? Rest
    : never
  : never;

/** A report is read by whoever asked for it, so it is written in their language. */
export function readinessText(key: Key, params?: ErrorParams): string {
  return translateError(currentLocale(), `servers.readiness.${key}`, params);
}

export const READINESS_MESSAGES = {
  get notProvisioned() {
    return readinessText("messages.notProvisioned");
  },
  get untrusted() {
    return translateError(currentLocale(), "servers.health.untrusted");
  },
  get contract() {
    return readinessText("messages.contract");
  },
  get agentError() {
    return readinessText("messages.agentError");
  },
  get offline() {
    return readinessText("messages.offline");
  },
  get timedOut() {
    return readinessText("messages.timedOut");
  },
  get featuresUnknown() {
    return readinessText("messages.featuresUnknown");
  },
  get dockerDown() {
    return readinessText("messages.dockerDown");
  },
  get traefikDown() {
    return readinessText("messages.traefikDown");
  },
  get traefikUnknown() {
    return readinessText("messages.traefikUnknown");
  },
  get metricsUnavailable() {
    return readinessText("messages.metricsUnavailable");
  },
  get diskUnmeasured() {
    return readinessText("messages.diskUnmeasured");
  },
  get noTeamAccess() {
    return readinessText("messages.noTeamAccess");
  },
};

export const READINESS_HINTS = {
  get installAgent() {
    return readinessText("hints.installAgent");
  },
  get reissue() {
    return readinessText("hints.reissue");
  },
  get agentLogs() {
    return readinessText("hints.agentLogs");
  },
  get offline() {
    return readinessText("hints.offline");
  },
  get updateAgent() {
    return readinessText("hints.updateAgent");
  },
  get startDocker() {
    return readinessText("hints.startDocker");
  },
  get installTraefik() {
    return readinessText("hints.installTraefik");
  },
  get publishWebPorts() {
    return readinessText("hints.publishWebPorts");
  },
  get freeWebPort() {
    return readinessText("hints.freeWebPort");
  },
  get freeDisk() {
    return readinessText("hints.freeDisk");
  },
  get retry() {
    return readinessText("hints.retry");
  },
  get grantTeamAccess() {
    return readinessText("hints.grantTeamAccess");
  },
};

export const READINESS_DETAILS = {
  get helloOk() {
    return readinessText("details.helloOk");
  },
  get contractOk() {
    return readinessText("details.contractOk");
  },
  get versionUnreported() {
    return readinessText("details.versionUnreported");
  },
  versionUncomparable: (v: string) =>
    readinessText("details.versionUncomparable", { version: v }),
  versionRunning: (v: string) =>
    readinessText("details.versionRunning", { version: v }),
  get featuresAllSupported() {
    return readinessText("details.featuresAllSupported");
  },
  featuresMissing: (names: string[]) =>
    readinessText("details.featuresMissing", {
      count: names.length,
      names: names.join(", "),
    }),
  dockerOk: (version: string) =>
    version
      ? readinessText("details.dockerOkVersion", { version })
      : readinessText("details.dockerOk"),
  get dockerSkippedStorageOnly() {
    return readinessText("details.dockerSkippedStorageOnly");
  },
  get traefikSkippedBuildOnly() {
    return readinessText("details.traefikSkippedBuildOnly");
  },
  get traefikOk() {
    return readinessText("details.traefikOk");
  },
  portHeldWithTraefik: (port: number) =>
    readinessText("details.portHeldWithTraefik", { port }),
  portHeldNoTraefik: (port: number) =>
    readinessText("details.portHeldNoTraefik", { port }),
  portHeldTraefikUnknown: (port: number) =>
    readinessText("details.portHeldTraefikUnknown", { port }),
  portFreeWithTraefik: (port: number) =>
    readinessText("details.portFreeWithTraefik", { port }),
  portFreeNoTraefik: (port: number) =>
    readinessText("details.portFreeNoTraefik", { port }),
  portFreeTraefikUnknown: (port: number) =>
    readinessText("details.portFreeTraefikUnknown", { port }),
  portUnsupported: (port: number) =>
    readinessText("details.portUnsupported", { port }),
  portFailed: (port: number) => readinessText("details.portFailed", { port }),
  portSkipped: (port: number) => readinessText("details.portSkipped", { port }),
  diskOk: (pct: number, free: string) =>
    readinessText("details.diskOk", { pct, free }),
  diskLow: (pct: number, free: string) =>
    readinessText("details.diskLow", { pct, free }),
  diskCritical: (pct: number, free: string) =>
    readinessText("details.diskCritical", { pct, free }),
  buildMissing: (label: string) =>
    readinessText("details.buildMissing", { label }),
  get teamsAll() {
    return readinessText("details.teamsAll");
  },
  teamsSome: (n: number) => readinessText("details.teamsSome", { count: n }),
  concurrency: (n: number) =>
    readinessText("details.concurrency", { count: n }),
};
