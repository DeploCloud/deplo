"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { Bone } from "@/components/ui/skeleton";
import { CopyButton } from "@/components/shared/copy-button";
import { DEPLO_COMMIT } from "@/lib/version";
import { SettingCard } from "./deplo-settings-panel/setting-item";

export interface DiagnosticHost {
  name: string;
  deploHost: boolean;
  agentVersion: string | null;
  dockerVersion: string;
  hostArch: string;
}

type Facts = {
  version: string;
  panelUrl: string;
  panelUrlSource: string;
  deploHostName: string | null;
  expectedAgentVersion: string;
  hosts: DiagnosticHost[];
  /** Chosen by the installer, never changed afterwards. */
  profile?: "standard" | "hosting";
};

// Ready to paste into a bug report.
export function diagnosticsReport(f: Facts, commit = DEPLO_COMMIT): string {
  const width = Math.max(4, ...f.hosts.map((h) => h.name.length));
  return [
    `Deplo          ${f.version}`,
    `commit         ${commit || "unknown"}`,
    `panel          ${f.panelUrl} (${f.panelUrlSource})`,
    `Deplo host     ${f.deploHostName ?? "not added as a server"}`,
    `expected agent ${f.expectedAgentVersion}`,
    "",
    `servers        ${f.hosts.length}`,
    ...f.hosts.map(
      (h) =>
        `  ${h.name.padEnd(width)}  agent ${h.agentVersion ?? "-"}  docker ${
          h.dockerVersion || "-"
        }  ${h.hostArch || "arch unknown"}`,
    ),
  ].join("\n");
}

export function InstanceFactsCard({
  facts,
  owner,
}: {
  facts: Facts;
  owner: React.ReactNode;
}) {
  const t = useTranslations("platform.facts");
  const tc = useTranslations("common");
  const agent =
    facts.hosts.find((h) => h.deploHost)?.agentVersion ??
    facts.expectedAgentVersion;
  const rows: [string, string][] = [
    [t("version"), facts.version],
    [t("commit"), DEPLO_COMMIT ? DEPLO_COMMIT.slice(0, 7) : t("unknown")],
    [t("address"), facts.panelUrl],
    [t("runsOn"), facts.deploHostName ?? t("notAdded")],
    [t("agent"), agent],
    [t("profile"), t(`profiles.${facts.profile ?? "standard"}`)],
  ];
  return (
    <SettingCard
      title={t("title")}
      action={
        <CopyButton value={() => diagnosticsReport(facts)} label={tc("copy")} />
      }
    >
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 px-4 py-4 text-sm sm:px-5">
        {rows.map(([label, value]) => (
          <React.Fragment key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="truncate text-right font-mono">{value}</dd>
          </React.Fragment>
        ))}
      </dl>
      {owner}
    </SettingCard>
  );
}

export function InstanceFactsSkeleton() {
  const t = useTranslations("platform.facts");
  return (
    <SettingCard title={t("title")}>
      <div className="space-y-2 px-4 py-4 text-sm sm:px-5">
        {(["version", "commit", "address", "runsOn", "agent"] as const).map(
          (l) => (
            <p key={l} className="flex justify-between gap-4">
              <span className="text-muted-foreground">{t(l)}</span>
              <Bone>0.0.0-canary.0</Bone>
            </p>
          ),
        )}
      </div>
    </SettingCard>
  );
}
