"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { FileUp } from "lucide-react";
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
import { FieldLabel } from "@/components/ui/info-tip";
import { Textarea } from "@/components/ui/textarea";
import {
  ServerTeamAccess,
  accessIsComplete,
  type ServerAccess,
  type TeamOption,
} from "@/components/servers/server-team-access";
import { gqlAction } from "@/lib/graphql-client";
import { type CertificateRow, FIELDS } from "./certificates-panel";

function PemField({
  id,
  label,
  info,
  placeholder,
  rows,
  value,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  info: string;
  placeholder: string;
  rows: number;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
}) {
  const t = useTranslations("domains.certificates");
  const file = React.useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor={id} info={info} docs="certificates.customInstall">
          {label}
        </FieldLabel>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => file.current?.click()}
        >
          <FileUp className="size-4" />
          {t("chooseFile")}
        </Button>
        <input
          ref={file}
          type="file"
          accept=".pem,.crt,.cer,.key,.txt"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onChange(await f.text());
          }}
        />
      </div>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        rows={rows}
        disabled={disabled}
        className="font-mono text-xs"
      />
    </div>
  );
}

export function AddCertificateDialog({
  open,
  teams,
  onOpenChange,
  onAdded,
}: {
  open: boolean;
  teams: TeamOption[];
  onOpenChange: (open: boolean) => void;
  onAdded: (next: CertificateRow[]) => void;
}) {
  const t = useTranslations("domains.certificates");
  const tCommon = useTranslations("common");
  const [pending, startTransition] = React.useTransition();
  const [certificate, setCertificate] = React.useState("");
  const [privateKey, setPrivateKey] = React.useState("");
  const [access, setAccess] = React.useState<ServerAccess>({
    allTeams: true,
    teamIds: [],
  });
  // Untouched, a renewal keeps the teams of the certificate it replaces.
  const [picked, setPicked] = React.useState(false);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await gqlAction<{ addCertificate: CertificateRow[] }>(
        `mutation AddCertificate($input: CertificateInput!, $access: CertificateAccessInput) {
          addCertificate(input: $input, access: $access) { ${FIELDS} }
        }`,
        { input: { certificate, privateKey }, access: picked ? access : null },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      onAdded(res.data?.addCertificate ?? []);
      onOpenChange(false);
      toast.success(t("added"));
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("add")}</DialogTitle>
          <DialogDescription>
            {t.rich("addDescription", {
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="certificates.customInstall" />
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <PemField
            id="certificate-pem"
            label={t("certificate")}
            info={t("certificateInfo")}
            placeholder="-----BEGIN CERTIFICATE-----"
            rows={7}
            value={certificate}
            onChange={setCertificate}
            disabled={pending}
          />
          <PemField
            id="certificate-key"
            label={t("privateKey")}
            info={t("privateKeyInfo")}
            placeholder="-----BEGIN PRIVATE KEY-----"
            rows={5}
            value={privateKey}
            onChange={setPrivateKey}
            disabled={pending}
          />
          <ServerTeamAccess
            label={t("teams")}
            info={t("teamsInfo")}
            docs="certificates.teams"
            allDescription={t("everyTeam")}
            value={access}
            teams={teams}
            disabled={pending}
            onChange={(next) => {
              setAccess(next);
              setPicked(true);
            }}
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
              disabled={
                pending ||
                !certificate.trim() ||
                !privateKey.trim() ||
                !accessIsComplete(access)
              }
            >
              {pending ? t("adding") : t("add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
