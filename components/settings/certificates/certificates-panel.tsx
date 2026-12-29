"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { type TeamOption } from "@/components/servers/server-team-access";
import { gqlAction } from "@/lib/graphql-client";
import { NoCertificatesArt } from "@/components/art/settings";
import { CertificateCard } from "./certificate-card";
import { AddCertificateDialog } from "./add-certificate-dialog";
import { TeamsDialog } from "./certificate-teams-dialog";

export type CertificateRow = {
  id: string;
  subject: string;
  domains: string[];
  issuer: string;
  notAfter: string;
  expired: boolean;
  expiresInDays: number;
  allTeams: boolean;
  teamIds: string[];
  usedBy: { domain: string; appName: string; teamName: string }[];
  keptOn: string[];
};

export const FIELDS =
  "id subject domains issuer notAfter expired expiresInDays allTeams teamIds keptOn usedBy { domain appName teamName }";

export function CertificatesPanel({
  certificates: initial,
  teams,
  loading = false,
}: {
  certificates: CertificateRow[];
  teams: TeamOption[];
  loading?: boolean;
}) {
  const t = useTranslations("domains.certificates");
  const [certificates, setCertificates] = React.useState(initial);
  const [adding, setAdding] = React.useState(false);
  const [addKey, setAddKey] = React.useState(0);
  const [sharing, setSharing] = React.useState<CertificateRow | null>(null);
  const [deleting, setDeleting] = React.useState<CertificateRow | null>(null);

  return (
    <div className="space-y-6" aria-busy={loading || undefined}>
      <PageHeader
        docs="certificates.custom"
        title={t("title")}
        description={t("description")}
        actions={
          <Button size="sm" onClick={() => setAdding(true)} disabled={loading}>
            <Plus className="size-4" />
            {t("add")}
          </Button>
        }
      />

      {certificates.length === 0 ? (
        <Bone box loading={loading} className="w-full rounded-xl">
          <EmptyState
            className={loading ? "w-full" : undefined}
            graphic={<NoCertificatesArt />}
            title={t("emptyTitle")}
            docs="certificates.custom"
            description={t("emptyDescription")}
          />
        </Bone>
      ) : (
        <div className="space-y-3">
          {certificates.map((c) => (
            <CertificateCard
              key={c.id}
              certificate={c}
              teams={teams}
              onShare={() => setSharing(c)}
              onDelete={() => setDeleting(c)}
            />
          ))}
        </div>
      )}

      <AddCertificateDialog
        key={addKey}
        open={adding}
        teams={teams}
        onOpenChange={setAdding}
        onAdded={(next) => {
          setCertificates(next);
          setAddKey((k) => k + 1);
        }}
      />
      <TeamsDialog
        key={sharing?.id ?? "none"}
        certificate={sharing}
        teams={teams}
        onOpenChange={(open) => !open && setSharing(null)}
        onSaved={(next) => {
          setCertificates(next);
          setSharing(null);
        }}
      />
      <ConfirmAction
        open={deleting !== null}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={t("deleteTitle")}
        description={t.rich("deleteDescription", {
          subject: deleting?.subject ?? "",
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={
          deleting?.keptOn.length
            ? t("deleteKeptOn", { servers: deleting.keptOn.join(", ") })
            : t("deleteGone")
        }
        confirmLabel={t("delete")}
        successMessage={t("deleted")}
        onConfirm={async () => {
          const res = await gqlAction<{ removeCertificate: CertificateRow[] }>(
            `mutation RemoveCertificate($id: ID!) { removeCertificate(id: $id) { ${FIELDS} } }`,
            { id: deleting!.id },
          );
          if (res.ok) setCertificates(res.data?.removeCertificate ?? []);
          return res;
        }}
      />
    </div>
  );
}
