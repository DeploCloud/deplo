"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { TriangleAlert } from "lucide-react";
import { DocsLink } from "@/components/ui/docs-link";
import { type HostnameCertificate } from "./use-hostname-certificate";
import { useFormats } from "@/lib/i18n/format";

export function OwnCertificateNote({
  certificate,
}: {
  certificate: HostnameCertificate | null;
}) {
  const t = useTranslations("domains.config.ownCertificate");
  const f = useFormats();
  if (!certificate)
    return (
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <TriangleAlert className="mt-0.5 size-3 shrink-0 text-warning" />
        <span>
          {t("none")} <DocsLink topic="certificates.custom" />
        </span>
      </p>
    );
  const values = {
    subject: certificate.subject,
    date: f.date(certificate.notAfter),
    count: Math.max(certificate.expiresInDays, 0),
    mono: (c: React.ReactNode) => <span className="font-mono">{c}</span>,
  };
  return (
    <p className="text-xs text-muted-foreground">
      {certificate.expiresInDays <= 21
        ? t.rich("coveredDaysLeft", values)
        : t.rich("covered", values)}
    </p>
  );
}
