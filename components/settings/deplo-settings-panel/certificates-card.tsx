"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { toast } from "sonner";
import { Mail, Server as ServerIcon, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Bone } from "@/components/ui/skeleton";
import { gqlAction } from "@/lib/graphql-client";
import {
  useConfirmGate,
  useSaveBarSection,
} from "@/components/shared/save-bar/save-bar";
import { SettingItem } from "./setting-item";

type CertificateAccount = {
  serverId: string;
  serverName: string;
  email: string | null;
  unavailable: string | null;
  customCertificates: number;
  expiresInDays: number | null;
};

const ACCOUNT_FIELDS =
  "serverId serverName email unavailable customCertificates expiresInDays";

export function CertificateEmailItem({
  onEmail,
  control,
}: {
  onEmail: (email: string | null) => void;
  control?: React.ReactNode;
}) {
  const [accounts, setAccounts] = React.useState<CertificateAccount[] | null>(
    null,
  );
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [email, setEmail] = React.useState("");
  const [loadedEmail, setLoadedEmail] = React.useState("");
  const confirm = useConfirmGate();

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await gqlAction<{
      serverCertificateAccounts: CertificateAccount[];
    }>(
      `mutation ServerCertificateAccounts {
        serverCertificateAccounts { ${ACCOUNT_FIELDS} }
      }`,
    );
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const next = res.data?.serverCertificateAccounts ?? [];
    setAccounts(next);
    const found = [
      ...new Set(next.map((a) => a.email).filter((e): e is string => !!e)),
    ];
    setEmail(found.length === 1 ? found[0] : "");
    setLoadedEmail(found.length === 1 ? found[0] : "");
  }, []);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  React.useEffect(() => onEmail(loadedEmail || null), [onEmail, loadedEmail]);

  const manageable = (accounts ?? []).filter((a) => !a.unavailable);
  const dirty =
    email.trim() !== "" &&
    manageable.some((a) => a.email !== email.trim().toLowerCase());

  useSaveBarSection({
    dirty,
    anchor: "acme-email-row",
    discard: () => setEmail(loadedEmail),
    save: async () => {
      if (!(await confirm.ask())) return false;
      const res = await gqlAction<{
        setCertificateEmail: CertificateAccount[];
      }>(
        `mutation SetCertificateEmail($email: String!) {
          setCertificateEmail(email: $email) { ${ACCOUNT_FIELDS} }
        }`,
        { email: email.trim() },
      );
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      const next = res.data?.setCertificateEmail ?? [];
      setAccounts(next);
      const done = next.filter(
        (a) => !a.unavailable && a.email === email.trim().toLowerCase(),
      );
      const failed = next.filter((a) => a.unavailable);
      if (failed.length > 0) {
        toast.warning(
          `Left alone: ${failed.map((a) => `${a.serverName} (${a.unavailable})`).join(", ")}`,
        );
      }
      if (done.length === 0) {
        toast.error("No server accepted the change");
        return false;
      }
      setLoadedEmail(email.trim().toLowerCase());
      setEmail(email.trim().toLowerCase());
      return true;
    },
  });

  return (
    <>
      <SettingItem
        id="acme-email-row"
        icon={Mail}
        title="Certificate email"
        htmlFor="acme-email"
        changed={dirty}
        info="Let's Encrypt sends expiry and revocation notices here, on every server, so use an address somebody reads."
        docs="panel.certEmail"
        control={control}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="acme-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ops@example.com"
            autoComplete="off"
            disabled={loading}
            className="min-w-0 flex-1 sm:max-w-xs"
          />
          {!error && (loading || (accounts?.length ?? 0) > 0) && (
            <span className="flex h-9 min-w-0 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium max-md:h-11">
              <ServerIcon className="size-4 shrink-0 text-muted-foreground" />
              {loading ? (
                <Bone>eu-main-1</Bone>
              ) : (
                <span className="truncate">
                  {accounts?.length === 1
                    ? accounts[0].serverName
                    : `All ${accounts?.length ?? 0} servers`}
                </span>
              )}
            </span>
          )}
        </div>
        {error ? (
          <p className="text-sm text-muted-foreground">{error}</p>
        ) : accounts?.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No servers connected yet.
          </p>
        ) : (
          <AccountsApart
            accounts={(accounts ?? []).filter(
              (a) => a.unavailable || a.email !== loadedEmail || expiring(a),
            )}
          />
        )}
        <p className="text-xs text-muted-foreground">
          Your own certificates live under{" "}
          <Link
            href="/settings/certificates"
            className="text-foreground underline-offset-4 hover:underline"
          >
            Certificates
          </Link>
          .
        </p>
      </SettingItem>

      <Dialog open={confirm.open} onOpenChange={(o) => !o && confirm.cancel()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Register certificates to {email.trim()}?</DialogTitle>
            <DialogDescription>
              Deplo restarts the proxy on {manageable.length} server
              {manageable.length === 1 ? "" : "s"}.{" "}
              <strong>Sites there blink for a few seconds.</strong>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={confirm.cancel}>
              Cancel
            </Button>
            <Button onClick={confirm.confirm}>Restart and save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const expiring = (a: CertificateAccount) =>
  a.customCertificates > 0 && a.expiresInDays !== null && a.expiresInDays <= 21;

// Only a server that is out of step with the email above, or needs a look, gets a line.
function AccountsApart({ accounts }: { accounts: CertificateAccount[] }) {
  if (accounts.length === 0) return null;
  return (
    <div className="divide-y divide-border rounded-lg border border-border">
      {accounts.map((account) => (
        <div
          key={account.serverId}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5 pr-2 pl-3"
        >
          <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <ServerIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{account.serverName}</span>
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <CertificateExpiry account={account} />
            <span
              className={
                account.unavailable
                  ? "text-xs text-muted-foreground"
                  : "font-mono text-xs text-muted-foreground"
              }
            >
              {account.unavailable ?? (account.email || "No address set")}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

function CertificateExpiry({ account }: { account: CertificateAccount }) {
  const days = account.expiresInDays;
  if (!expiring(account) || days === null) return null;
  return (
    <Badge variant="destructive">
      <TriangleAlert className="size-3" />
      {days < 0
        ? "Certificate expired"
        : days === 0
          ? "Certificate expires today"
          : `Certificate expires in ${days} day${days === 1 ? "" : "s"}`}
    </Badge>
  );
}
