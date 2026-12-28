"use client";

import * as React from "react";
import { Mail } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StackField } from "@/components/settings/deplo-settings-panel/general-parts";
import { Collapse } from "@/components/shared/collapse";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";

// Names, not copy: they read the same in every language.
const RESEND = "Resend";
const SMTP_EXAMPLE = "smtp.example.com";

export interface InstanceEmailDraft {
  provider: "smtp" | "resend" | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  secretSet: boolean;
}

type Draft = {
  provider: "off" | "smtp" | "resend";
  host: string;
  port: string;
  user: string;
  secret: string;
};

const draftOf = (e: InstanceEmailDraft): Draft => ({
  provider: e.provider ?? "off",
  host: e.smtpHost ?? "",
  port: String(e.smtpPort ?? 587),
  user: e.smtpUser ?? "",
  secret: "",
});

export function InstanceEmailRow({ email }: { email: InstanceEmailDraft }) {
  const t = useTranslations("platform.email");
  const tc = useTranslations("integrations.notifications.config");
  const [sending, setSending] = React.useState(false);
  const draft = useSavedDraft(draftOf(email), {
    anchor: "instance-email-row",
    save: (d) =>
      gqlAction(
        `mutation($input: InstanceEmailInput!) {
           updateInstanceEmail(input: $input) { provider }
         }`,
        {
          input: {
            provider: d.provider === "off" ? null : d.provider,
            smtpHost: d.host,
            smtpPort: Number(d.port) || null,
            smtpUser: d.user,
            secret: d.secret || null,
          },
        },
      ),
  });
  const d = draft.value;
  const edit = (patch: Partial<Draft>) =>
    draft.set((v) => ({ ...v, ...patch }));
  const keep = email.secretSet ? tc("stored") : undefined;

  async function sendTest() {
    setSending(true);
    const res = await gqlAction<{ sendInstanceTestEmail: string }>(
      `mutation { sendInstanceTestEmail }`,
    );
    setSending(false);
    if (res.ok)
      toast.success(
        t("testSent", { email: res.data?.sendInstanceTestEmail ?? "" }),
      );
    else toast.error(res.error);
  }

  return (
    <>
      <StackField
        id="instance-email-row"
        changed={draft.dirty}
        title={t("title")}
        htmlFor="instance-email-provider"
        info={
          <>
            {t("description")} {t("info")}
          </>
        }
        docs="branding.email"
      >
        <Select
          value={d.provider}
          onValueChange={(v) => edit({ provider: v as Draft["provider"] })}
        >
          <SelectTrigger id="instance-email-provider" className="h-11">
            <div className="flex min-w-0 items-center gap-3">
              <Mail className="size-4 shrink-0 text-muted-foreground" />
              <SelectValue />
            </div>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="off">{t("off")}</SelectItem>
            <SelectItem value="smtp">{tc("smtpServer")}</SelectItem>
            <SelectItem value="resend">{RESEND}</SelectItem>
          </SelectContent>
        </Select>
      </StackField>
      {/* The padding inside the Collapse is the room a field's focus ring draws in. */}
      <div className="-mx-1 max-sm:-mt-4 sm:order-last sm:col-span-full">
        <Collapse open={d.provider !== "off"} className="px-1 pt-4 pb-1">
          <div className="grid gap-3 pt-1 sm:grid-cols-2">
            {d.provider === "smtp" ? (
              <>
                <Field id="email-host" label={tc("smtpHost")}>
                  <Input
                    id="email-host"
                    value={d.host}
                    onChange={(e) => edit({ host: e.target.value })}
                    placeholder={SMTP_EXAMPLE}
                    autoComplete="off"
                  />
                </Field>
                <Field id="email-port" label={tc("port")}>
                  <Input
                    id="email-port"
                    inputMode="numeric"
                    value={d.port}
                    onChange={(e) => edit({ port: e.target.value })}
                  />
                </Field>
                <Field id="email-user" label={tc("username")}>
                  <Input
                    id="email-user"
                    value={d.user}
                    onChange={(e) => edit({ user: e.target.value })}
                    autoComplete="off"
                  />
                </Field>
                <Field id="email-secret" label={tc("smtpPassword")}>
                  <Input
                    id="email-secret"
                    type="password"
                    value={d.secret}
                    onChange={(e) => edit({ secret: e.target.value })}
                    placeholder={keep}
                    autoComplete="new-password"
                  />
                </Field>
              </>
            ) : (
              <Field id="email-key" label={tc("resendKey")}>
                <Input
                  id="email-key"
                  type="password"
                  value={d.secret}
                  onChange={(e) => edit({ secret: e.target.value })}
                  placeholder={keep ?? tc("resendKeyPlaceholder")}
                  autoComplete="new-password"
                />
              </Field>
            )}
          </div>
          {email.provider && (
            <div className="flex justify-end pt-3">
              <Button
                variant="outline"
                size="sm"
                disabled={draft.dirty || sending}
                onClick={sendTest}
              >
                {t("test")}
              </Button>
            </div>
          )}
        </Collapse>
      </div>
    </>
  );
}

function Field({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
