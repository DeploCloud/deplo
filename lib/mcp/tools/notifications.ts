import * as z from "zod";
import { tool, type McpToolDef } from "./tool-def";
import {
  ALL_ALERTS,
  ALL_CHANNELS,
  type AlertKey,
} from "@/lib/types/notification";

const CHANNEL_FIELDS = `id kind name enabled url target emailFrom emailProvider
  smtpHost smtpPort smtpUser secretSet secret2Set alerts`;

const channelInput = z.object({
  kind: z.enum(ALL_CHANNELS),
  name: z.string().optional(),
  enabled: z.boolean().optional(),
  url: z.string().optional().describe("discord, slack, msteams, webhook."),
  target: z.string().optional().describe("email address or telegram chat id."),
  emailFrom: z.string().optional(),
  emailProvider: z.enum(["smtp", "resend"]).optional(),
  smtpHost: z.string().optional(),
  smtpPort: z.number().int().optional(),
  smtpUser: z.string().optional(),
  alerts: z
    .array(z.enum(ALL_ALERTS as [AlertKey, ...AlertKey[]]))
    .optional()
    .describe("Omit for the usual ones, or to keep them on an edit."),
  secrets: z
    .object({ secret: z.string().optional(), secret2: z.string().optional() })
    .optional()
    .describe("Write-only; omit one to keep it."),
});

export const NOTIFICATIONS: McpToolDef[] = [
  tool({
    name: "list_notification_channels",
    title: "List notification channels",
    description:
      "Where this team is told about deploys and alerts: email, Slack, Discord, Telegram, webhooks. Credentials are masked.",
    group: "Notifications",
    requires: "manage_notifications",
    readOnly: true,
    idempotent: true,
    input: z.object({}),
    query: /* GraphQL */ `
      query McpNotificationChannels {
        notificationChannels { ${CHANNEL_FIELDS} }
      }
    `,
  }),
  tool({
    name: "save_notification_channel",
    title: "Create or edit a notification channel",
    description:
      "Create a channel (kind, name, where it posts, which alerts), or replace one by passing its id.",
    group: "Notifications",
    requires: "manage_notifications",
    input: z.object({
      id: z.string().optional(),
      input: channelInput,
    }),
    query: /* GraphQL */ `
      mutation McpSaveNotificationChannel(
        $id: ID
        $input: NotificationChannelInput!
      ) {
        saveNotificationChannel(id: $id, input: $input) { ${CHANNEL_FIELDS} }
      }
    `,
  }),
  tool({
    name: "test_notification_channel",
    title: "Send a test notification",
    description: "Send a test message through one channel.",
    group: "Notifications",
    requires: "manage_notifications",
    idempotent: true,
    input: z.object({ id: z.string() }),
    query: /* GraphQL */ `
      mutation McpTestNotificationChannel($id: ID!) {
        testNotificationChannel(id: $id)
      }
    `,
  }),
  tool({
    name: "delete_notification_channel",
    title: "Delete a notification channel",
    description:
      "Remove a notification channel, so nothing is sent through it any more.",
    group: "Notifications",
    requires: "manage_notifications",
    destructive: true,
    input: z.object({ id: z.string() }),
    query: /* GraphQL */ `
      mutation McpDeleteNotificationChannel($id: ID!) {
        deleteNotificationChannel(id: $id)
      }
    `,
  }),
];
