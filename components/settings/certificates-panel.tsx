"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  ChevronDown,
  FileUp,
  Plus,
  Trash2,
  TriangleAlert,
  Users,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { Bone } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { RowActions } from "@/components/shared/row-actions";
import {
  ServerTeamAccess,
  accessIsComplete,
  type ServerAccess,
  type TeamOption,
} from "@/components/servers/server-team-access";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { NoCertificatesArt } from "@/components/art/settings";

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

const FIELDS =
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
  const [certificates, setCertificates] = React.useState(initial);
  const [adding, setAdding] = React.useState(false);
  const [addKey, setAddKey] = React.useState(0);
  const [sharing, setSharing] = React.useState<CertificateRow | null>(null);
  const [deleting, setDeleting] = React.useState<CertificateRow | null>(null);

  return (
    <div className="space-y-6" aria-busy={loading || undefined}>
      <PageHeader
        docs="certificates.custom"
        title="Certificates"
        description="Your own certificates. Deplo installs each one on the servers whose domains it covers."
        actions={
          <Button size="sm" onClick={() => setAdding(true)} disabled={loading}>
            <Plus className="size-4" />
            Add certificate
          </Button>
        }
      />

      {certificates.length === 0 ? (
        <Bone box loading={loading} className="w-full rounded-xl">
          <EmptyState
            className={loading ? "w-full" : undefined}
            graphic={<NoCertificatesArt />}
            title="No certificates of your own"
            docs="certificates.custom"
            description="Domains get a free certificate automatically. Add one only for a wildcard or a certificate you already have."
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
        title="Delete certificate?"
        description={
          <>
            Deplo takes the certificate for <strong>{deleting?.subject}</strong>{" "}
            off every server.
          </>
        }
        consequence={
          deleting?.keptOn.length
            ? `It comes off ${deleting.keptOn.join(", ")} too, where it was found: whatever it served there loses it.`
            : "Its private key is gone for good: to use it again, upload it again."
        }
        confirmLabel="Delete"
        successMessage="Certificate deleted"
        onConfirm={async () => {
          const res = await gqlAction<{ removeCertificate: CertificateRow[] }>(
            `mutation RemoveCertificate($id: String!) { removeCertificate(id: $id) { ${FIELDS} } }`,
            { id: deleting!.id },
          );
          if (res.ok) setCertificates(res.data?.removeCertificate ?? []);
          return res;
        }}
      />
    </div>
  );
}

function ExpiryBadge({ certificate }: { certificate: CertificateRow }) {
  const days = certificate.expiresInDays;
  if (certificate.expired)
    return (
      <Badge variant="destructive" className="gap-1">
        <TriangleAlert className="size-3" />
        Expired
      </Badge>
    );
  if (days <= 21)
    return (
      <Badge variant="destructive" className="gap-1">
        <TriangleAlert className="size-3" />
        {days <= 0
          ? "Expires today"
          : `${days} day${days === 1 ? "" : "s"} left`}
      </Badge>
    );
  return (
    <Badge variant="muted">
      Expires {new Date(certificate.notAfter).toLocaleDateString()}
    </Badge>
  );
}

function CertificateCard({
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
  const [open, setOpen] = React.useState(false);
  const used = certificate.usedBy.length;
  const shared = certificate.allTeams
    ? "All teams"
    : certificate.teamIds.length === 1
      ? (teams.find((t) => t.id === certificate.teamIds[0])?.name ?? "1 team")
      : `${certificate.teamIds.length} teams`;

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
            {certificate.domains.join(", ") || "No domains"}
          </p>
          <p className="text-xs text-muted-foreground">
            Issued by {certificate.issuer}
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
                Used by {used} domain{used === 1 ? "" : "s"}
                <ChevronDown
                  className={cn(
                    "size-3 transition-transform",
                    open && "rotate-180",
                  )}
                />
              </button>
            ) : certificate.keptOn.length > 0 ? null : (
              <span>Not used yet</span>
            )}
            {certificate.keptOn.length > 0 && (
              <>
                {used > 0 && <span aria-hidden>·</span>}
                <span>Found on {certificate.keptOn.join(", ")}</span>
              </>
            )}
          </p>
        </div>
        <RowActions
          title={certificate.subject}
          actions={[
            { label: "Teams", icon: Users, onSelect: onShare },
            {
              label: "Delete",
              icon: Trash2,
              onSelect: onDelete,
              destructive: true,
            },
          ]}
        >
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={onShare}>
              <Users className="size-4" />
              Teams
            </Button>
            <Button variant="ghost" size="sm" onClick={onDelete}>
              <Trash2 className="size-4" />
              Delete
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
          Choose file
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

function AddCertificateDialog({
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
      toast.success("Certificate added - Deplo installs it where it is needed");
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add certificate</DialogTitle>
          <DialogDescription>
            Deplo installs it on the servers that need it.{" "}
            <strong>Their proxy restarts</strong> for a moment.{" "}
            <DocsLink topic="certificates.customInstall" />
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <PemField
            id="certificate-pem"
            label="Certificate"
            info="The full chain: your certificate first, then any intermediates. Usually the file named fullchain.pem."
            placeholder="-----BEGIN CERTIFICATE-----"
            rows={7}
            value={certificate}
            onChange={setCertificate}
            disabled={pending}
          />
          <PemField
            id="certificate-key"
            label="Private key"
            info="The key this certificate was issued for, without a passphrase. It is stored encrypted and never shown again."
            placeholder="-----BEGIN PRIVATE KEY-----"
            rows={5}
            value={privateKey}
            onChange={setPrivateKey}
            disabled={pending}
          />
          <ServerTeamAccess
            label="Teams"
            info="Which teams may use it. One that replaces a certificate keeps that one's teams unless you pick here."
            docs="certificates.teams"
            allDescription="Every team can use it"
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
              Cancel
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
              {pending ? "Adding" : "Add certificate"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TeamsDialog({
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
        `mutation SetCertificateTeams($id: String!, $access: CertificateAccessInput!) {
          setCertificateTeams(id: $id, access: $access) { ${FIELDS} }
        }`,
        { id: certificate.id, access },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      onSaved(res.data?.setCertificateTeams ?? []);
      toast.success("Teams saved");
    });
  }

  return (
    <Dialog
      open={certificate !== null}
      onOpenChange={(o) => !pending && onOpenChange(o)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Teams for {certificate?.subject}</DialogTitle>
          <DialogDescription>
            Only these teams can serve their domains with it.{" "}
            <DocsLink topic="certificates.teams" />
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <ServerTeamAccess
            label={null}
            allDescription="Every team can use it"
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
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || !accessIsComplete(access)}
            >
              {pending ? "Saving" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
