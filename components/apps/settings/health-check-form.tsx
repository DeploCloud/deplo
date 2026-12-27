"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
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
  const t = useTranslations("appSettings.healthCheck");
  const ta = useTranslations("appSettings");
  const tn = useTranslations("newApp.advanced");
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
      title={t("title")}
      description={
        <>
          {t("description")} <DocsLink topic="health.overview" />
        </>
      }
      control={
        <Switch
          id="health-check-enabled"
          aria-label={t("title")}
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
                info={t("typeInfo")}
                docs="health.overview"
              >
                {t("type")}
              </FieldLabel>
              <Select
                value={form.type}
                onValueChange={(v) => set("type", v as "http" | "command")}
              >
                <SelectTrigger id="health-check-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="http">{t("http")}</SelectItem>
                  <SelectItem value="command">{t("command")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {form.type === "http" ? (
              <>
                <div className="grid gap-2">
                  <FieldLabel
                    htmlFor="health-check-path"
                    docs="health.overview"
                    info={t("pathInfo")}
                  >
                    {t("path")}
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
                    info={t("portInfo")}
                  >
                    {tn("port")}
                  </FieldLabel>
                  <Input
                    id="health-check-port"
                    value={form.port}
                    onChange={(e) => set("port", e.target.value)}
                    placeholder={t("portPlaceholder")}
                    inputMode="numeric"
                  />
                </div>
              </>
            ) : (
              <div className="grid gap-2 sm:col-span-2">
                <FieldLabel
                  htmlFor="health-check-command"
                  docs="health.overview"
                  info={t("commandInfo")}
                >
                  {t("command")}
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
              ["intervalS", "timeoutS", "retries", "startPeriodS"] as const
            ).map((key) => (
              <div key={key} className="grid gap-2">
                <FieldLabel
                  htmlFor={`health-check-${key}`}
                  info={t(`fields.${key}.info`)}
                  docs="health.overview"
                >
                  {t(`fields.${key}.label`)}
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
            {ta("appliedNextDeploy")}
          </p>
        </div>
      )}
    </FeatureRow>
  );
}
