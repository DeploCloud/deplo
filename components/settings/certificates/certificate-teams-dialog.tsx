"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DocsLink } from "@/components/ui/docs-link";
import {
  ServerTeamAccess,
  accessIsComplete,
  type ServerAccess,
  type TeamOption,
} from "@/components/servers/server-team-access";
import { gqlAction } from "@/lib/graphql-client";
import { type CertificateRow, FIELDS } from "./certificates-panel";

export function TeamsDialog({
  certificate,
  teams,
  onOpenChange,
  onSaved,
}: {
  certificate: CertificateRow | null;
  teams: TeamOption[];
  onOpenChange: (open: boolean) => void;
  onSaved: (next: CertificateRow[]) => void;
}) {
  const t = useTranslations("domains.certificates");
  const tCommon = useTranslations("common");
  const [pending, startTransition] = React.useTransition();
  const [access, setAccess] = React.useState<ServerAccess>({
    allTeams: certificate?.allTeams ?? true,
    teamIds: certificate?.teamIds ?? [],
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!certificate) return;
    startTransition(async () => {
      const res = await gqlAction<{ setCertificateTeams: CertificateRow[] }>(
        `mutation SetCertificateTeams($id: ID!, $access: CertificateAccessInput!) {
          setCertificateTeams(id: $id, access: $access) { ${FIELDS} }
        }`,
        { id: certificate.id, access },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      onSaved(res.data?.setCertificateTeams ?? []);
      toast.success(t("teamsSaved"));
    });
  }

  return (
    <Dialog
      open={certificate !== null}
      onOpenChange={(o) => !pending && onOpenChange(o)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("teamsTitle", { subject: certificate?.subject ?? "" })}
          </DialogTitle>
          <DialogDescription>
            {t("teamsDescription")} <DocsLink topic="certificates.teams" />
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <ServerTeamAccess
            label={null}
            allDescription={t("everyTeam")}
            value={access}
            teams={teams}
            disabled={pending}
            onChange={setAccess}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              {tCommon("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending || !accessIsComplete(access)}
            >
              {pending ? t("saving") : tCommon("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
