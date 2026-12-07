"use client";

import * as React from "react";
import { HeartPulse } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { FieldLabel } from "@/components/ui/info-tip";
import { DocsLink } from "@/components/ui/docs-link";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import {
  healthCheckFromForm,
  healthCheckProblem,
  healthCheckToForm,
  type HealthCheckForm,
} from "@/lib/apps/health-check-model";
import type { HealthCheck } from "@/lib/types/container";

const SAVE = /* GraphQL */ `
  mutation ($id: ID!, $input: HealthCheckInput) {
    updateAppHealthCheck(id: $id, input: $input) {
      id
    }
  }
`;

export function HealthCheckForm({
  appId,
  healthCheck,
}: {
  appId: string;
  healthCheck: HealthCheck | null;
}) {
  const draft = useSavedDraft(healthCheckToForm(healthCheck), {
    anchor: "health-check",
    problem: (f) => healthCheckProblem(healthCheckFromForm(f)),
    save: (f) => gqlAction(SAVE, { id: appId, input: healthCheckFromForm(f) }),
  });
  const form = draft.value;
  const set = <K extends keyof HealthCheckForm>(
    key: K,
    value: HealthCheckForm[K],
  ) => draft.set((f) => ({ ...f, [key]: value }));

  return (
    <FeatureRow
      id="health-check"
      changed={draft.dirty}
      icon={HeartPulse}
      title="Health check"
      description={
        <>
          Ask the app whether it is really working, not just running.{" "}
          <DocsLink topic="health.overview" />
        </>
      }
      control={
        <Switch
          id="health-check-enabled"
          checked={form.enabled}
          onCheckedChange={(v) => set("enabled", v)}
        />
      }
    >
      {form.enabled && (
        <div className="mt-4 grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <FieldLabel
                htmlFor="health-check-type"
                info="HTTP asks the app for a path, from the server, so it works on any image. Command runs a shell line inside the container and reads its exit code."
                docs="health.overview"
              >
                Check
              </FieldLabel>
              <Select
                value={form.type}
                onValueChange={(v) => set("type", v as "http" | "command")}
              >
                <SelectTrigger id="health-check-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="http">HTTP request</SelectItem>
                  <SelectItem value="command">Command</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {form.type === "http" ? (
              <>
                <div className="grid gap-2">
                  <FieldLabel
                    htmlFor="health-check-path"
                    docs="health.overview"
                    info="The path Deplo asks for. Anything under 400 is healthy."
                  >
                    Path
                  </FieldLabel>
                  <Input
                    id="health-check-path"
                    value={form.path}
                    onChange={(e) => set("path", e.target.value)}
                    placeholder="/healthz"
                    spellCheck={false}
                  />
                </div>
                <div className="grid gap-2">
                  <FieldLabel
                    htmlFor="health-check-port"
                    docs="health.overview"
                    info="The port inside the container. Leave it empty to use the app's own port."
                  >
                    Port
                  </FieldLabel>
                  <Input
                    id="health-check-port"
                    value={form.port}
                    onChange={(e) => set("port", e.target.value)}
                    placeholder="The app's port"
                    inputMode="numeric"
                  />
                </div>
              </>
            ) : (
              <div className="grid gap-2 sm:col-span-2">
                <FieldLabel
                  htmlFor="health-check-command"
                  docs="health.overview"
                  info="Runs through a shell, so a pipe or a fallback works. Exit 0 means healthy."
                >
                  Command
                </FieldLabel>
                <Input
                  id="health-check-command"
                  value={form.command}
                  onChange={(e) => set("command", e.target.value)}
                  placeholder="pg_isready -U app"
                  spellCheck={false}
                />
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            {(
              [
                ["intervalS", "Interval", "Seconds between checks."],
                [
                  "timeoutS",
                  "Timeout",
                  "Seconds one check may take before it counts as a failure.",
                ],
                [
                  "retries",
                  "Retries",
                  "Consecutive failures before the app is called unhealthy.",
                ],
                [
                  "startPeriodS",
                  "Start period",
                  "Seconds of grace while the app boots, when a failure does not count.",
                ],
              ] as const
            ).map(([key, label, info]) => (
              <div key={key} className="grid gap-2">
                <FieldLabel
                  htmlFor={`health-check-${key}`}
                  info={info}
                  docs="health.overview"
                >
                  {label}
                </FieldLabel>
                <Input
                  id={`health-check-${key}`}
                  value={form[key]}
                  onChange={(e) => set(key, e.target.value)}
                  inputMode="numeric"
                />
              </div>
            ))}
          </div>

          {draft.problem && (
            <p className="text-sm text-destructive">{draft.problem}</p>
          )}

          <p className="text-sm text-muted-foreground">
            Applied on the next deploy.
          </p>
        </div>
      )}
    </FeatureRow>
  );
}
