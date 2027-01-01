import { status as GrpcStatus } from "@grpc/grpc-js";

import { AgentUnreachableError } from "../agent-client/errors";
import {
  READINESS_DETAILS,
  READINESS_HINTS,
  READINESS_MESSAGES,
  readinessText,
} from "./messages";
import type { ReadinessCheck } from "./types";

interface BuildMethodSpec {
  id: string;
  capability: string;
  label: string;
  supported: string;
}

export const BUILD_METHODS: readonly BuildMethodSpec[] = [
  {
    id: "build.dockerfile",
    capability: "deploy.dockerfile",
    label: "Dockerfile",
    get supported() {
      return readinessText("supported.dockerfile");
    },
  },
  {
    id: "build.image",
    capability: "deploy.image",
    get label() {
      return readinessText("labels.image");
    },
    get supported() {
      return readinessText("supported.image");
    },
  },
  {
    id: "build.compose",
    capability: "deploy.compose.multi",
    get label() {
      return readinessText("labels.stack");
    },
    get supported() {
      return readinessText("supported.compose");
    },
  },
  {
    id: "build.compose-source",
    capability: "deploy.compose.source",
    label: "Docker Compose",
    get supported() {
      return readinessText("supported.composeSource");
    },
  },
  {
    id: "build.railpack",
    capability: "deploy.railpack",
    label: "Railpack",
    get supported() {
      return readinessText("supported.railpack");
    },
  },
] as const;

const PLATFORM_FEATURES: readonly {
  capability: string;
  feature: Parameters<typeof readinessText>[0];
}[] = [
  { capability: "metrics", feature: "features.metrics" },
  { capability: "container-stats", feature: "features.containerStats" },
  { capability: "checkport", feature: "features.checkport" },
  { capability: "backup", feature: "features.backup" },
  { capability: "self-update", feature: "features.selfUpdate" },
  { capability: "volume-copy", feature: "features.volumeCopy" },
  {
    capability: "volume-copy-hardened",
    feature: "features.volumeCopyHardened",
  },
  { capability: "files-copy", feature: "features.filesCopy" },
  { capability: "deploy.registry-auth", feature: "features.registryAuth" },
] as const;

export function helloFailure(err: unknown): ReadinessCheck {
  const row = (detail: string, hint: string): ReadinessCheck => ({
    id: "agent.hello",
    group: "agent",
    label: readinessText("labels.handshake"),
    severity: "fail",
    detail,
    hint,
  });
  if (err instanceof AgentUnreachableError) {
    if (err.trust)
      return row(READINESS_MESSAGES.untrusted, READINESS_HINTS.reissue);
    return err.code === GrpcStatus.DEADLINE_EXCEEDED
      ? row(READINESS_MESSAGES.timedOut, READINESS_HINTS.offline)
      : row(READINESS_MESSAGES.offline, READINESS_HINTS.offline);
  }
  return row(READINESS_MESSAGES.agentError, READINESS_HINTS.agentLogs);
}

const AGENT_SEMVER_RE = /^v?\d+\.\d+\.\d+/;
const stripV = (v: string) => v.replace(/^v/i, "");

export function versionCheck(agentVersion: string): ReadinessCheck {
  const base = {
    id: "agent.version",
    group: "agent" as const,
    label: readinessText("labels.version"),
  };
  if (!agentVersion)
    return {
      ...base,
      severity: "info",
      detail: READINESS_DETAILS.versionUnreported,
    };
  if (!AGENT_SEMVER_RE.test(agentVersion))
    return {
      ...base,
      severity: "info",
      detail: READINESS_DETAILS.versionUncomparable(agentVersion),
    };
  return {
    ...base,
    severity: "pass",
    detail: READINESS_DETAILS.versionRunning(stripV(agentVersion)),
  };
}

export function featuresCheck(capabilities: string[]): ReadinessCheck {
  const base = {
    id: "agent.features",
    group: "agent" as const,
    label: readinessText("labels.features"),
  };
  if (capabilities.length === 0)
    return {
      ...base,
      severity: "skip",
      detail: READINESS_MESSAGES.featuresUnknown,
      hint: READINESS_HINTS.updateAgent,
    };
  const missing = PLATFORM_FEATURES.filter(
    (f) => !capabilities.includes(f.capability),
  );
  if (missing.length === 0)
    return {
      ...base,
      severity: "pass",
      detail: READINESS_DETAILS.featuresAllSupported,
    };
  return {
    ...base,
    severity: "warn",
    detail: READINESS_DETAILS.featuresMissing(
      missing.map((f) => readinessText(f.feature)),
    ),
    hint: READINESS_HINTS.updateAgent,
  };
}

export function buildChecks(capabilities: string[]): ReadinessCheck[] {
  if (capabilities.length === 0)
    return [
      {
        id: "build.unknown",
        group: "build",
        label: readinessText("labels.build"),
        severity: "skip",
        detail: READINESS_MESSAGES.featuresUnknown,
        hint: READINESS_HINTS.updateAgent,
      },
    ];
  return BUILD_METHODS.map((m) =>
    capabilities.includes(m.capability)
      ? {
          id: m.id,
          group: "build" as const,
          label: m.label,
          severity: "pass" as const,
          detail: m.supported,
        }
      : {
          id: m.id,
          group: "build" as const,
          label: m.label,
          severity: "warn" as const,
          detail: READINESS_DETAILS.buildMissing(m.label),
          hint: READINESS_HINTS.updateAgent,
        },
  );
}
