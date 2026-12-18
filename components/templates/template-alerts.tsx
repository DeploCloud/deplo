"use client";

import { useTranslations } from "next-intl";
import {
  templateAlert,
  WizardAlerts,
} from "@/components/apps/new-app-wizard/wizard-alerts";
import type { CatalogTemplateVariant } from "@/lib/templates/types";

export function TemplateAlerts({
  alerts,
}: {
  alerts: CatalogTemplateVariant["alerts"];
}) {
  const t = useTranslations("common");
  return (
    <WizardAlerts
      alerts={alerts.map((a) => templateAlert(a, t("learnMore")))}
    />
  );
}
