"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Trash2, TriangleAlert, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { RowActions } from "@/components/shared/row-actions";
import { type TeamOption } from "@/components/servers/server-team-access";
import { useFormats } from "@/lib/i18n/format";
import { ExpandChevron } from "@/components/motion/expand-chevron";
import { ReaderTime } from "@/components/shared/reader-time";
import { type CertificateRow } from "./certificates-panel";

function ExpiryBadge({ certificate }: { certificate: CertificateRow }) {
  const t = useTranslations("domains.certificates");
  const f = useFormats();
  const days = certificate.expiresInDays;
  if (certificate.expired)
    return (
      <Badge variant="destructive" className="gap-1">
        <TriangleAlert className="size-3" />
        {t("expired")}
      </Badge>
    );
  if (days <= 21)
    return (
      <Badge variant="destructive" className="gap-1">
        <TriangleAlert className="size-3" />
        {days <= 0 ? t("expiresToday") : t("daysLeft", { count: days })}
      </Badge>
    );
  return (
    <Badge variant="muted">
      <ReaderTime>
        {t("expires", { date: f.date(certificate.notAfter) })}
      </ReaderTime>
    </Badge>
  );
}

export function CertificateCard({
  certificate,
  teams,
  onShare,
  onDelete,
}: {
  certificate: CertificateRow;
  teams: TeamOption[];
  onShare: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("domains.certificates");
  const [open, setOpen] = React.useState(false);
  const used = certificate.usedBy.length;
  const shared = certificate.allTeams
    ? t("allTeams")
    : certificate.teamIds.length === 1
      ? (teams.find((team) => team.id === certificate.teamIds[0])?.name ??
        t("teamCount", { count: 1 }))
      : t("teamCount", { count: certificate.teamIds.length });

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium">
              {certificate.subject}
            </span>
            <ExpiryBadge certificate={certificate} />
          </div>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {certificate.domains.join(", ") || t("noDomains")}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("issuedBy", { issuer: certificate.issuer })}
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span>{shared}</span>
            <span aria-hidden>·</span>
            {used > 0 ? (
              <button
                type="button"
                className="inline-flex items-center gap-0.5 hover:text-foreground"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
              >
                {t("usedBy", { count: used })}
                <ExpandChevron down open={open} className="size-3" />
              </button>
            ) : certificate.keptOn.length > 0 ? null : (
              <span>{t("notUsed")}</span>
            )}
            {certificate.keptOn.length > 0 && (
              <>
                {used > 0 && <span aria-hidden>·</span>}
                <span>
                  {t("foundOn", { servers: certificate.keptOn.join(", ") })}
                </span>
              </>
            )}
          </p>
        </div>
        <RowActions
          title={certificate.subject}
          actions={[
            { label: t("teams"), icon: Users, onSelect: onShare },
            {
              label: t("delete"),
              icon: Trash2,
              onSelect: onDelete,
              destructive: true,
            },
          ]}
        >
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={onShare}>
              <Users className="size-4" />
              {t("teams")}
            </Button>
            <Button variant="ghost" size="sm" onClick={onDelete}>
              <Trash2 className="size-4" />
              {t("delete")}
            </Button>
          </div>
        </RowActions>
      </div>
      {open && used > 0 && (
        <ul className="mt-3 space-y-1 border-t border-border pt-3">
          {certificate.usedBy.map((u) => (
            <li
              key={`${u.domain}-${u.appName}`}
              className="flex flex-wrap items-center justify-between gap-x-3 text-xs"
            >
              <span className="truncate font-mono">{u.domain}</span>
              <span className="text-muted-foreground">
                {u.appName} · {u.teamName}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
