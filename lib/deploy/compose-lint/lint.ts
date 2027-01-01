import yaml from "../../yaml";
import { brandName } from "../../branding/current";

import {
  REPLICAS_DATA_MESSAGE,
  composeReplicasBesideOneCopy,
  composeReplicasConflicts,
  oneCopyServiceReason,
} from "../replicas";
import { stackBuilds } from "../deplo-image";
import type { LintDiagnostic, LintSeverity } from "./diagnostics";
import {
  composeBuildReachesHost,
  composeUsesExternalMerge,
  externalMergeMessage,
} from "./host-privileges";
import { lintService } from "./lint-service";
import { composeJoinsForeignNetwork, sharedNetworkKeys } from "./networks";
import { fileSourcedKeys, foreignVolumeKeys } from "./volumes";
import { lineOfAppKey, lineOfServiceField, lineOfTopKey } from "./yaml-lines";

interface YamlMark {
  line: number;
  column: number;
}
function markOf(e: unknown): YamlMark | null {
  if (e && typeof e === "object" && "mark" in e) {
    const mark = (e as { mark?: { line?: number; column?: number } }).mark;
    if (mark && typeof mark.line === "number") {
      return { line: mark.line, column: mark.column ?? 0 };
    }
  }
  return null;
}

type ComposeDoc = {
  services?: unknown;
  networks?: unknown;
  version?: unknown;
  [k: string]: unknown;
};

// `brand` is for the browser: only the server's brandName() knows the instance's name.
export function lintCompose(
  source: string,
  brand = brandName(),
): LintDiagnostic[] {
  const diags: LintDiagnostic[] = [];
  const lines = source.split("\n");

  if (!source.trim()) {
    return [
      {
        severity: "error",
        rule: "empty",
        message: "Compose file is empty. Add a `services:` block to deploy.",
        line: 1,
      },
    ];
  }

  let doc: ComposeDoc;
  try {
    doc = (yaml.load(source) as ComposeDoc) ?? {};
  } catch (e) {
    const mark = markOf(e);
    const message = e instanceof Error ? e.message.split("\n")[0] : String(e);
    const isTab =
      /tab/i.test(message) ||
      (mark != null && /\t/.test(lines[mark.line] ?? ""));
    return [
      {
        severity: "error",
        rule: isTab ? "indentation-tabs" : "yaml-parse",
        params: { error: message },
        message: isTab
          ? "YAML doesn't allow tabs for indentation - use spaces."
          : `Invalid YAML: ${message}`,
        line: mark ? mark.line + 1 : 1,
        column: mark ? mark.column + 1 : undefined,
      },
    ];
  }

  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    return [
      {
        severity: "error",
        rule: "top-level-map",
        message:
          "Top level of a compose file must be a mapping (services, networks and so on).",
        line: 1,
      },
    ];
  }

  if ("version" in doc) {
    diags.push({
      severity: "warning",
      rule: "obsolete-version",
      message:
        "`version` is obsolete in Compose v2 and is ignored. You can remove it.",
      line: lineOfTopKey(lines, "version"),
    });
  }

  const services = doc.services;
  if (services === undefined) {
    diags.push({
      severity: "error",
      rule: "no-services",
      message: `No \`services:\` defined. ${brand} has nothing to deploy.`,
      line: 1,
    });
    return sortDiags(diags);
  }
  if (
    services === null ||
    typeof services !== "object" ||
    Array.isArray(services)
  ) {
    diags.push({
      severity: "error",
      rule: "services-shape",
      message: "`services:` must be a mapping of service-name → config.",
      line: lineOfTopKey(lines, "services"),
    });
    return sortDiags(diags);
  }
  const appEntries = Object.entries(services as Record<string, unknown>);
  if (appEntries.length === 0) {
    diags.push({
      severity: "error",
      rule: "empty-services",
      message: "`services:` is empty. Add at least one service.",
      line: lineOfTopKey(lines, "services"),
    });
    return sortDiags(diags);
  }

  const shared = sharedNetworkKeys(doc);
  const builds = stackBuilds(services as Record<string, unknown>);
  for (const [name, raw] of appEntries) {
    const svcLine = lineOfAppKey(lines, name);

    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      diags.push({
        severity: "error",
        rule: "service-shape",
        params: { name },
        message: `Service \`${name}\` must be a mapping (image, ports, environment and so on).`,
        line: svcLine,
      });
      continue;
    }
    lintService(
      {
        name,
        svc: raw as Record<string, unknown>,
        services: services as Record<string, unknown>,
        svcLine,
        lines,
        brand,
        diags,
      },
      { shared, builds },
    );
  }

  checkTopLevelStorage(doc, lines, diags);
  checkWholeStack(source, lines, brand, diags);
  return sortDiags(diags);
}

function checkTopLevelStorage(
  doc: ComposeDoc,
  lines: string[],
  diags: LintDiagnostic[],
): void {
  const topLevelVolumes =
    doc.volumes &&
    typeof doc.volumes === "object" &&
    !Array.isArray(doc.volumes)
      ? (doc.volumes as Record<string, unknown>)
      : {};
  for (const key of foreignVolumeKeys(topLevelVolumes)) {
    diags.push({
      severity: "warning",
      rule: "foreign-volume",
      params: { key },
      message: `Volume \`${key}\` points at storage outside this app (an existing volume, or a path on the server). This needs the "Bind server folders" permission.`,
      line: lineOfTopKey(lines, "volumes"),
    });
  }

  for (const block of ["secrets", "configs"] as const) {
    const raw = doc[block];
    const map =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    for (const key of fileSourcedKeys(map)) {
      diags.push({
        severity: "warning",
        rule: "host-file-source",
        params: { key: `${block}.${key}` },
        message: `\`${block}.${key}\` reads a file from the server into the container. This needs the "Bind server folders" permission.`,
        line: lineOfTopKey(lines, block),
      });
    }
  }
}

function checkWholeStack(
  source: string,
  lines: string[],
  brand: string,
  diags: LintDiagnostic[],
): void {
  const merge = composeUsesExternalMerge(source);
  if (merge) {
    diags.push({
      severity: "error",
      rule: "external-merge",
      params: { key: merge },
      message: externalMergeMessage(merge, brand),
      line: merge === "include" ? lineOfTopKey(lines, "include") : 1,
    });
  }
  if (composeJoinsForeignNetwork(source)) {
    diags.push({
      severity: "warning",
      rule: "foreign-network",
      message:
        "A service here joins a network this app doesn't own (an existing network by name, one bridged onto the server, or one on public addresses). That reaches other stacks' private services. This needs the \"Bind server folders\" permission.",
      line: lineOfTopKey(lines, "networks"),
    });
  }
  if (composeBuildReachesHost(source)) {
    diags.push({
      severity: "warning",
      rule: "build-host-context",
      message:
        'A `build:` here reaches a path on the server (an absolute or `..` context/dockerfile, an SSH key, the server\'s network, or a privileged build). This needs the "Bind server folders" permission.',
      line: 1,
    });
  }

  for (const name of composeReplicasConflicts(source)) {
    diags.push({
      severity: "error",
      rule: "replicas-storage",
      message: REPLICAS_DATA_MESSAGE,
      line: lineOfServiceField(lines, lineOfAppKey(lines, name), "deploy"),
    });
  }

  // Said at save time, not only in the deploy log: this stack's replicas stop together on every deploy.
  const held = composeReplicasBesideOneCopy(source);
  if (held)
    diags.push({
      severity: "info",
      rule: "replicas-offline-deploy",
      params: { service: held },
      message: `${oneCopyServiceReason(held)}, so every deploy takes this stack offline briefly, its replicas included.`,
      line: lineOfAppKey(lines, held),
    });
}

function sortDiags(diags: LintDiagnostic[]): LintDiagnostic[] {
  return [...diags].sort(
    (a, b) =>
      a.line - b.line || severityRank(a.severity) - severityRank(b.severity),
  );
}
function severityRank(s: LintSeverity): number {
  return s === "error" ? 0 : s === "warning" ? 1 : 2;
}
