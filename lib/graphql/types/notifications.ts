import { builder } from "../builder";
import {
  deleteNotificationChannel,
  getWebPushPublicKey,
  listNotificationChannels,
  saveNotificationChannel,
  sendTestNotification,
  subscribeWebPush,
  teamPushChannel,
  unsubscribeWebPush,
} from "@/lib/data/notifications";
import {
  ALL_ALERTS,
  ALL_CHANNELS,
  type NotificationChannelInstance,
} from "@/lib/types/notification";

const ChannelKindEnum = builder.enumType("NotificationChannelKind", {
  values: ALL_CHANNELS,
});
const AlertEnum = builder.enumType("NotificationAlert", { values: ALL_ALERTS });
const EmailProviderEnum = builder.enumType("EmailProvider", {
  values: ["smtp", "resend"] as const,
});

const ChannelRef = builder
  .objectRef<NotificationChannelInstance>("NotificationChannel")
  .implement({
    description:
      "Where a team is told about deploys and alerts. Which fields matter depends on `kind`; a credential is never returned, only whether one is set.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      kind: t.field({ type: ChannelKindEnum, resolve: (c) => c.kind }),
      name: t.exposeString("name"),
      enabled: t.exposeBoolean("enabled"),
      url: t.exposeString("url", {
        description:
          "The webhook URL (discord, slack, msteams, webhook). Masked for an API token; saving the mask back keeps the stored one.",
      }),
      target: t.exposeString("target", {
        description: "The address (email) or chat id (telegram).",
      }),
      emailFrom: t.exposeString("emailFrom"),
      emailProvider: t.field({
        type: EmailProviderEnum,
        resolve: (c) => c.emailProvider,
      }),
      smtpHost: t.exposeString("smtpHost"),
      smtpPort: t.exposeInt("smtpPort"),
      smtpUser: t.exposeString("smtpUser"),
      secretSet: t.exposeBoolean("secretSet", {
        description:
          "Whether `secret` is stored: the Telegram bot token or the SMTP password.",
      }),
      secret2Set: t.exposeBoolean("secret2Set", {
        description: "Whether `secret2` is stored: the Resend API key.",
      }),
      alerts: t.field({ type: [AlertEnum], resolve: (c) => c.alerts }),
    }),
  });

const ChannelSecretsInput = builder.inputType(
  "NotificationChannelSecretsInput",
  {
    description: "Write-only. Leave one out to keep the stored value.",
    fields: (t) => ({
      secret: t.string({ required: false }),
      secret2: t.string({ required: false }),
    }),
  },
);

const ChannelInput = builder.inputType("NotificationChannelInput", {
  description:
    "A channel's settings. Only `kind` is required; send the fields that kind uses. Without `enabled` or `alerts` a new channel is on with the usual alerts, and an existing one keeps its own.",
  fields: (t) => ({
    kind: t.field({ type: ChannelKindEnum, required: true }),
    name: t.string({ required: false }),
    enabled: t.boolean({ required: false }),
    url: t.string({ required: false }),
    target: t.string({ required: false }),
    emailFrom: t.string({ required: false }),
    emailProvider: t.field({ type: EmailProviderEnum, required: false }),
    smtpHost: t.string({ required: false }),
    smtpPort: t.int({ required: false }),
    smtpUser: t.string({ required: false }),
    alerts: t.field({ type: [AlertEnum], required: false }),
    secrets: t.field({ type: ChannelSecretsInput, required: false }),
  }),
});

const TeamPushChannel = builder.enumType("TeamPushChannel", {
  values: {
    ON: { value: "on" },
    OFF: { value: "off" },
    NONE: { value: "none" },
  } as const,
});

builder.queryFields((t) => ({
  notificationChannels: t.field({
    type: [ChannelRef],
    authScopes: { capability: "manage_notifications" },
    description:
      "The active team's configured channels, each with its own subscribed alerts. Needs `manage_notifications`: a channel carries the webhook URL, which is the credential for the room it posts in, so an API token reads it masked. Saving the mask back keeps the stored URL.",
    resolve: () => listNotificationChannels(),
  }),
  teamPushChannel: t.field({
    type: TeamPushChannel,
    authScopes: { loggedIn: true },
    description:
      "Whether the active team sends alerts to phones: ON, OFF (a push channel exists but is turned off) or NONE.",
    resolve: () => teamPushChannel(),
  }),
  webPushPublicKey: t.field({
    type: "String",
    authScopes: { loggedIn: true },
    description:
      "This instance's VAPID public key, minted on first use. Public by design.",
    resolve: () => getWebPushPublicKey(),
  }),
}));

builder.mutationFields((t) => ({
  saveNotificationChannel: t.field({
    type: ChannelRef,
    authScopes: { capability: "manage_notifications" },
    unauthorizedError: () =>
      "You can’t change notification channels with your role in this team. Ask a team admin for the Manage notifications permission.",
    description:
      "Create a channel (omit id) or replace one. Returns the saved channel.",
    args: {
      id: t.arg.id({ required: false }),
      input: t.arg({ type: ChannelInput, required: true }),
    },
    resolve: (_r, { id, input }) =>
      saveNotificationChannel(id ? String(id) : null, input),
  }),
  deleteNotificationChannel: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_notifications" },
    unauthorizedError: () =>
      "You can’t delete notification channels with your role in this team. Ask a team admin for the Manage notifications permission.",
    description: "Remove a channel. Its subscribed alerts go with it.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await deleteNotificationChannel(String(id));
      return true;
    },
  }),
  testNotificationChannel: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_notifications" },
    unauthorizedError: () =>
      "You can’t test notification channels with your role in this team. Ask a team admin for the Manage notifications permission.",
    description:
      "Send a one-off test alert through one channel, using its saved config.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await sendTestNotification(String(id));
      return true;
    },
  }),
  subscribeWebPush: t.field({
    type: "Boolean",
    authScopes: { loggedIn: true },
    description: "Register this browser for push alerts in the active team.",
    args: {
      endpoint: t.arg.string({ required: true }),
      p256dh: t.arg.string({ required: true }),
      auth: t.arg.string({ required: true }),
    },
    resolve: async (_r, args) => {
      await subscribeWebPush(args);
      return true;
    },
  }),
  unsubscribeWebPush: t.field({
    type: "Boolean",
    authScopes: { loggedIn: true },
    description: "Forget this browser's push registration.",
    args: { endpoint: t.arg.string({ required: true }) },
    resolve: async (_r, { endpoint }) => {
      await unsubscribeWebPush(endpoint);
      return true;
    },
  }),
}));
