"use client";

import * as React from "react";
import { Bell, Server } from "lucide-react";
import { useTranslations } from "next-intl";

import { CHANNEL_BRAND } from "@/components/settings/channel-brand";
import { ResendIcon } from "@/components/shared/service-icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  NotificationChannelInput,
  NotificationChannelInstance,
} from "@/lib/types/notification";

export type Secrets = NonNullable<NotificationChannelInput["secrets"]>;
export type Draft = Omit<NotificationChannelInstance, "id">;

export const channelInput = (d: Draft, secrets: Secrets) => ({
  kind: d.kind,
  name: d.name,
  enabled: d.enabled,
  url: d.url,
  target: d.target,
  emailFrom: d.emailFrom,
  emailProvider: d.emailProvider,
  smtpHost: d.smtpHost,
  smtpPort: d.smtpPort,
  smtpUser: d.smtpUser,
  alerts: d.alerts,
  secrets,
});

export interface ChannelConfigProps {
  draft: Draft;
  secrets: Secrets;
  onPatch: (value: Partial<Draft>) => void;
  onSecret: (key: keyof Secrets, value: string) => void;
  readOnly: boolean;
}

export function isChannelReady(i: Draft, s: Secrets): boolean {
  const has = (stored: boolean, typed?: string) => stored || !!typed;
  switch (i.kind) {
    case "push":
      return true;
    case "email":
      return (
        !!i.target &&
        (i.emailProvider === "smtp"
          ? !!i.smtpHost
          : has(i.secret2Set, s.secret2))
      );
    case "discord":
    case "slack":
    case "webhook":
    case "msteams":
      return !!i.url;
    case "telegram":
      return !!i.target && has(i.secretSet, s.secret);
  }
}

export function channelTarget(i: Draft): string {
  switch (i.kind) {
    case "push":
      return "";
    case "email":
    case "telegram":
      return i.target;
    case "discord":
    case "slack":
    case "msteams":
    case "webhook":
      return trimSecret(i.url);
  }
}

function trimSecret(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    return (
      u.host + (parts.length > 1 ? `/${parts.slice(0, -1).join("/")}` : "")
    );
  } catch {
    return "";
  }
}

export function ChannelConfig(props: ChannelConfigProps) {
  const t = useTranslations("integrations.notifications.config");
  const tc = useTranslations("common");
  const { draft: i, secrets: s, onPatch, onSecret, readOnly } = props;
  const text = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    placeholder: string,
  ) => (
    <Field label={label}>
      {(id) => (
        <Input
          id={id}
          value={value}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="font-mono text-sm"
        />
      )}
    </Field>
  );
  const secret = (
    label: string,
    key: keyof Secrets,
    stored: boolean,
    placeholder: string,
  ) => (
    <Field label={label}>
      {(id) => (
        <Input
          id={id}
          type="password"
          value={s[key] ?? ""}
          disabled={readOnly}
          onChange={(e) => onSecret(key, e.target.value)}
          autoComplete="off"
          placeholder={stored ? t("stored") : placeholder}
          className="font-mono text-sm"
        />
      )}
    </Field>
  );
  const webhook = (label: string, placeholder: string) =>
    text(label, i.url, (v) => onPatch({ url: v }), placeholder);

  switch (i.kind) {
    case "push": {
      const brand = CHANNEL_BRAND.push;
      return (
        <div
          className="flex items-start gap-3 rounded-xl border p-3"
          style={{
            backgroundColor: `color-mix(in oklab, ${brand.bg} 10%, transparent)`,
            borderColor: `color-mix(in oklab, ${brand.bg} 35%, transparent)`,
          }}
        >
          <Bell
            className="mt-0.5 size-4 shrink-0"
            style={{ color: brand.bg }}
          />
          <p className="text-sm leading-snug">{t("pushHint")}</p>
        </div>
      );
    }

    case "email": {
      const smtp = i.emailProvider === "smtp";
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {text(
            t("sendTo"),
            i.target,
            (v) => onPatch({ target: v }),
            "alerts@example.com",
          )}
          <Field label={t("transport")}>
            {(id) => (
              <Select
                disabled={readOnly}
                value={i.emailProvider}
                onValueChange={(v) =>
                  onPatch({ emailProvider: v as "smtp" | "resend" })
                }
              >
                <SelectTrigger id={id}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="resend">
                    <span className="flex items-center gap-2">
                      <ResendIcon className="size-3.5" />
                      Resend
                    </span>
                  </SelectItem>
                  <SelectItem value="smtp">
                    <span className="flex items-center gap-2">
                      <Server className="size-3.5 text-muted-foreground" />
                      {t("smtpServer")}
                    </span>
                  </SelectItem>
                </SelectContent>
              </Select>
            )}
          </Field>
          {text(
            t("from"),
            i.emailFrom,
            (v) => onPatch({ emailFrom: v }),
            "deplo@example.com",
          )}
          {smtp ? (
            <>
              {text(
                t("smtpHost"),
                i.smtpHost,
                (v) => onPatch({ smtpHost: v }),
                "smtp.example.com",
              )}
              <Field label={t("port")}>
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    value={i.smtpPort}
                    disabled={readOnly}
                    onChange={(e) =>
                      onPatch({ smtpPort: Number(e.target.value) || 587 })
                    }
                    className="font-mono text-sm"
                  />
                )}
              </Field>
              {text(
                t("username"),
                i.smtpUser,
                (v) => onPatch({ smtpUser: v }),
                "",
              )}
              {secret(
                tc("password.label"),
                "secret",
                i.secretSet,
                t("smtpPassword"),
              )}
            </>
          ) : (
            secret(
              t("resendKey"),
              "secret2",
              i.secret2Set,
              t("resendKeyPlaceholder"),
            )
          )}
        </div>
      );
    }

    case "discord":
      return webhook(t("webhookUrl"), "https://discord.com/api/webhooks/");
    case "slack":
      return webhook(t("webhookUrl"), "https://hooks.slack.com/services/");
    case "webhook":
      return webhook(t("url"), "https://example.com/hooks/deplo");
    case "msteams":
      return webhook(
        t("workflowUrl"),
        "https://prod-00.westeurope.logic.azure.com/workflows/",
      );

    case "telegram":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {secret(t("botToken"), "secret", i.secretSet, "123456:ABC-DEF")}
          {text(
            t("chatId"),
            i.target,
            (v) => onPatch({ target: v }),
            "-1001234567890",
          )}
        </div>
      );
  }
}

function Field({
  label,
  children,
}: {
  label: string;
  children: (id: string) => React.ReactNode;
}) {
  const id = React.useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children(id)}
    </div>
  );
}
