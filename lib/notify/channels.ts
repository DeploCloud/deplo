import "server-only";

import { createTranslator } from "next-intl";

import { ALERT_CATEGORIES } from "../alerts";
import { assertSafeOutboundUrl, fetchPublic } from "../outbound-url";
import { sendEmail, type EmailConfig } from "./email";
import { sendWebPushTo } from "./web-push";
import type { AlertKey } from "../types/notification";
import { userError } from "../i18n/user-error";
import { messagesFor } from "../i18n/catalog";
import { brandName } from "../branding/current";
import type { Locale } from "../i18n/locales";
import {
  emailLocale,
  inLocale,
  instanceLocale,
  notifyText,
  type Localized,
} from "./text";

export type AlertChannel =
  | { kind: "discord"; webhookUrl: string }
  | { kind: "slack"; webhookUrl: string }
  | { kind: "telegram"; botToken: string; chatId: string }
  | { kind: "webhook"; url: string }
  | { kind: "email"; to: string; config: EmailConfig }
  | { kind: "push"; teamId: string; userId?: string }
  | { kind: "msteams"; webhookUrl: string };

export const CHANNEL_TIMEOUT_MS = 5_000;

export interface AlertMessage extends Localized {
  key: AlertKey;
  url: string | null;
  ts: string;
  appId?: string | null;
}

export async function sendToChannel(
  channel: AlertChannel,
  sent: AlertMessage,
  signal?: AbortSignal,
): Promise<void> {
  // Push picks each subscriber's own language.
  if (channel.kind === "push")
    return sendWebPushTo(channel.teamId, channel.userId ?? null, sent);
  const locale =
    channel.kind === "email"
      ? await emailLocale(channel.to)
      : await instanceLocale();
  const msg = inLocale(sent, locale);
  switch (channel.kind) {
    case "discord":
      await postJson(
        channel.webhookUrl,
        "Discord webhook URL",
        discordPayload(msg, locale),
        signal,
      );
      return;

    case "slack":
      await postJson(
        channel.webhookUrl,
        "Slack webhook URL",
        {
          username: brandName(),
          text: `*${msg.title}*\n${msg.body}${linkLine(msg)}`,
        },
        signal,
      );
      return;

    case "telegram": {
      const res = await fetch(
        `https://api.telegram.org/bot${channel.botToken}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: channel.chatId,
            text: `${cut(`${msg.title}\n${msg.body}`, TELEGRAM_MAX - linkLine(msg).length)}${linkLine(msg)}`,
            disable_web_page_preview: true,
          }),
          redirect: "manual",
          signal,
        },
      );
      if (!res.ok) throw await telegramError(res);
      return;
    }

    case "webhook":
      await postJson(
        channel.url,
        "Webhook URL",
        {
          event: msg.key,
          title: msg.title,
          body: msg.body,
          url: msg.url,
          ts: msg.ts,
        },
        signal,
      );
      return;

    case "email":
      await sendEmail(
        channel.config,
        {
          to: channel.to,
          subject: msg.title,
          text: `${msg.body}${linkLine(msg)}`,
        },
        signal,
      );
      return;

    case "msteams":
      await postJson(
        channel.webhookUrl,
        "Microsoft Teams webhook URL",
        teamsPayload(msg, locale),
        signal,
      );
      return;

    default: {
      const unreachable: never = channel;
      throw new Error(`No sender for channel ${JSON.stringify(unreachable)}`);
    }
  }
}

// Longer than this and the service refuses the whole message.
const TELEGRAM_MAX = 4096;
const DISCORD_TITLE_MAX = 256;
const DISCORD_DESCRIPTION_MAX = 4096;
const TEAMS_TITLE_MAX = 256;
const TEAMS_BODY_MAX = 4096;

function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  // toWellFormed: the cut can fall inside an emoji.
  return `${text
    .slice(0, max - 1)
    .toWellFormed()
    .replace(/\uFFFD$/, "")}…`;
}

function linkLine(msg: AlertMessage): string {
  return msg.url ? `\n${msg.url}` : "";
}

function discordPayload(msg: AlertMessage, locale: Locale) {
  const t = createTranslator({
    locale,
    messages: messagesFor(locale),
    namespace: "integrations.alerts",
  });
  const category = ALERT_CATEGORIES.find((c) => c.alerts.includes(msg.key));
  return {
    username: brandName(),
    embeds: [
      {
        author: {
          name: notifyText(locale, "channel.author", {
            category: category
              ? t(`categories.${category.key}.label`)
              : notifyText(locale, "channel.alerts"),
          }),
        },
        title: cut(msg.title, DISCORD_TITLE_MAX),
        ...(msg.url ? { url: msg.url } : {}),
        description: cut(msg.body, DISCORD_DESCRIPTION_MAX),
        color: embedColor(msg.key),
        fields: [
          {
            name: notifyText(locale, "channel.event"),
            value: t(`catalog.${msg.key}.label`),
            inline: true,
          },
        ],
        timestamp: msg.ts,
      },
    ],
  };
}

// A workflow posts only an adaptive card. Text runs, because a TextBlock reads Markdown.
function teamsPayload(msg: AlertMessage, locale: Locale) {
  const text = (run: { text: string; size?: string; weight?: string }) => ({
    type: "RichTextBlock",
    inlines: [{ type: "TextRun", ...run }],
  });
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [
            text({
              text: cut(msg.title, TEAMS_TITLE_MAX),
              size: "Medium",
              weight: "Bolder",
            }),
            text({ text: cut(msg.body, TEAMS_BODY_MAX) }),
          ],
          ...(msg.url
            ? {
                actions: [
                  {
                    type: "Action.OpenUrl",
                    title: notifyText(locale, "channel.open"),
                    url: msg.url,
                  },
                ],
              }
            : {}),
        },
      },
    ],
  };
}

const DANGER = new Set<AlertKey>([
  "app_crash_loop",
  "app_restarts_paused",
  "server_offline",
  "server_unmanageable",
  "server_trust_changed",
  "server_identity_copied",
  "agent_incompatible",
  "git_connection_failing",
  "failed_logins",
]);
const GOOD = new Set<AlertKey>([
  "server_online",
  "database_ready",
  "store_app_updated",
]);
const WARN = new Set<AlertKey>([
  "cron_run_lost",
  "app_unresponsive",
  "app_out_of_memory",
  "team_usage_high",
  "security_update_available",
  "deployment_interrupted",
  "database_rebuilt",
  "database_deleted",
  "server_resources_high",
  "server_disk_low",
  "certificate_expiring",
  "domain_dns_drift",
  "teardown_abandoned",
  "ip_ports_not_moved",
  "start_given_up",
  "git_access_missing",
  "deplo_auto_update_stopped",
  "extension_paused",
  "extension_log_full",
]);

function embedColor(key: AlertKey): number {
  if (key.endsWith("_failed") || DANGER.has(key)) return 0xff5c5c;
  if (key.endsWith("_succeeded") || GOOD.has(key)) return 0x50e3c2;
  if (WARN.has(key)) return 0xf5a623;
  return 0x5b9dff;
}

async function postJson(
  url: string,
  label: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<void> {
  await assertSafeOutboundUrl(url, label);
  const res = await fetchPublic(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "manual",
    signal,
  });
  if (!res.ok)
    throw userError("integrations.notifications.returned", {
      service: label.replace(/ URL$/, ""),
      status: String(res.status),
    });
}

async function telegramError(res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { description?: string };
    if (body.description) return new Error(body.description);
  } catch {}
  return userError("integrations.notifications.returned", {
    service: "Telegram",
    status: String(res.status),
  });
}
