"use client";

import * as React from "react";
import { ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { SOURCE_TABS } from "@/components/apps/source-tabs";
import { ComposeDomainPicker } from "@/components/apps/wizard/compose-domain-picker";
import { SourceMark } from "@/components/apps/wizard/source-tiles";
import { WizardCard } from "@/components/apps/wizard/wizard-card";
import { AdvancedSection } from "@/components/apps/wizard/advanced-section";
import { LogoTile } from "@/components/templates/logo-tile";
import { DocsLink } from "@/components/ui/docs-link";
import { FieldLabel } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import {
  needsHostAccess,
  type LintDiagnostic,
} from "@/lib/deploy/compose-lint/diagnostics";
import type { ComposeRouteCandidate } from "@/lib/deploy/compose-lint/routing";
import type { DeploySource } from "@/lib/types/app";

import { ComposeSummary } from "./compose-summary";
import { templateTitle } from "./source-hints";
import { templateAlert, WizardAlerts, type WizardAlert } from "./wizard-alerts";
import type { WizardTemplate } from "./types";

export function DetailsStep({
  heading,
  isTemplate,
  template,
  source,
  meta,
  onBack,
  onNext,
  usesGit,
  onCreateWithoutDeploy,
  nextDisabled,
  pending,
  sourceFields,
  useCompose,
  composeServices,
  composeDiags,
  onOpenCompose,
  routeCandidates,
  extraRouted,
  setExtraRouted,
  inputsField,
  nameField,
  noServer,
  hasServers,
  advanced,
}: {
  heading?: { title: string; description: string };
  isTemplate: boolean;
  template?: WizardTemplate;
  source: DeploySource | null;
  meta: React.ReactNode;
  onBack: () => void;
  onNext: () => void;
  usesGit: boolean;
  onCreateWithoutDeploy?: () => void;
  nextDisabled: boolean;
  pending: boolean;
  sourceFields: React.ReactNode;
  useCompose: boolean;
  composeServices: string[];
  composeDiags: LintDiagnostic[];
  onOpenCompose: () => void;
  routeCandidates: ComposeRouteCandidate[];
  extraRouted: string[];
  setExtraRouted: React.Dispatch<React.SetStateAction<string[]>>;
  inputsField?: React.ReactNode;
  nameField: React.ReactNode;
  noServer: React.ReactNode;
  hasServers: boolean;
  advanced: React.ReactNode;
}) {
  const t = useTranslations("newApp");
  const tc = useTranslations("common");
  const tab = SOURCE_TABS.find((s) => s.id === source);
  const alerts: WizardAlert[] = [
    ...(isTemplate
      ? template!.alerts.map((a) => templateAlert(a, tc("learnMore")))
      : []),
    ...(useCompose && needsHostAccess(composeDiags)
      ? [
          {
            type: "warning" as const,
            icon: ShieldAlert,
            content: (
              <>
                {t("details.hostAccess")} <DocsLink topic="hostAccess.gated" />
              </>
            ),
          },
        ]
      : []),
  ];

  return (
    <WizardCard
      title={
        heading
          ? heading.title
          : isTemplate
            ? templateTitle(template!)
            : t("details.deployFrom", {
                source: t(`sources.${tab!.key}.label`),
              })
      }
      icon={heading || isTemplate ? undefined : <SourceMark tab={tab!} />}
      description={
        heading
          ? heading.description
          : isTemplate
            ? template!.description
            : t(`sources.${tab!.key}.blurb`)
      }
      meta={meta}
      backLabel={
        isTemplate && !template!.imported ? t("backToTemplates") : tc("back")
      }
      onBack={onBack}
      onNext={onNext}
      nextLabel={usesGit ? t("next") : t("deploy")}
      deploy={!usesGit}
      onCreateWithoutDeploy={onCreateWithoutDeploy}
      nextDisabled={nextDisabled}
      pending={pending}
    >
      {sourceFields}

      {isTemplate && (
        <TemplateIntro
          managed={Boolean(template!.store)}
          logo={
            <LogoTile
              src={template!.logo}
              accent={template!.veil}
              size={48}
              logoSize={32}
              className="rounded-lg"
            />
          }
        />
      )}

      {inputsField}

      {useCompose && (!isTemplate || template!.imported) && (
        <ComposeSummary
          services={composeServices}
          diagnostics={composeDiags}
          onOpen={onOpenCompose}
        />
      )}

      <WizardAlerts alerts={alerts} />

      {useCompose && routeCandidates.length > 1 && (
        <ComposeDomainPicker
          candidates={routeCandidates}
          selected={extraRouted}
          onToggle={(service, on) =>
            setExtraRouted((prev) =>
              on ? [...prev, service] : prev.filter((s) => s !== service),
            )
          }
        />
      )}

      {!usesGit && nameField}
      {!usesGit && noServer}
      {!usesGit && hasServers && advanced}
    </WizardCard>
  );
}

function TemplateIntro({
  logo,
  managed = false,
}: {
  logo: React.ReactNode;
  managed?: boolean;
}) {
  const t = useTranslations("newApp.details");
  return (
    <div className="flex items-center gap-4 rounded-xl border border-border p-3">
      {logo}
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">
        {t(managed ? "templateIntroManaged" : "templateIntro")}{" "}
        <DocsLink topic={managed ? "store.updates" : "deploy.appStore"} />
      </p>
    </div>
  );
}

const noop = () => {};

// A template's step before the page answers: the address names the template, the catalog the rest.
export function TemplateStepSkeleton({
  slug,
  meta,
}: {
  slug: string;
  meta: React.ReactNode;
}) {
  const t = useTranslations("newApp");
  return (
    <WizardCard
      title={<Bone>{t("details.skeletonName")}</Bone>}
      description={
        // A typical catalog length (median to third quartile, 75-87 characters): two lines.
        <Bone>{t("details.skeletonDescription")}</Bone>
      }
      meta={meta}
      backLabel={t("backToTemplates")}
      onBack={noop}
      onNext={noop}
      nextLabel={t("deploy")}
      deploy
      onCreateWithoutDeploy={noop}
    >
      <TemplateIntro
        logo={<Skeleton className="size-12 shrink-0 rounded-lg" />}
      />
      <AppNameField value={slug} />
      <AdvancedSection summary={<Bone>{t("details.skeletonServer")}</Bone>}>
        {null}
      </AdvancedSection>
    </WizardCard>
  );
}

export function AppNameField({
  value,
  onChange,
}: {
  value: string;
  onChange?: (value: string) => void;
}) {
  const t = useTranslations("newApp.details");
  return (
    <div className="space-y-2">
      <FieldLabel htmlFor="name" info={t("nameInfo")}>
        {t("nameLabel")}
      </FieldLabel>
      <Input
        id="name"
        value={value}
        readOnly={!onChange}
        onChange={(e) => onChange?.(e.target.value)}
        placeholder={t("namePlaceholder")}
      />
    </div>
  );
}
