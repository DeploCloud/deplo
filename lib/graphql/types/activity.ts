import { builder } from "../builder";
import { GitProviderKindEnum } from "./enums";
import { VarAuthorRef } from "./env";
import { listActivity, localizeActivity } from "@/lib/data/activity";
import { currentLocale } from "@/lib/i18n/request-locale";
import type { Activity, ActivityType } from "@/lib/types/activity";

const ActivityTypeEnum = builder.enumType("ActivityType", {
  values: [
    "deployment",
    "app",
    "security_update",
    "project",
    "database",
    "domain",
    "env",
    "member",
    "security",
    "server",
    "integration",
    "instance",
    "backup",
    "s3",
    "cron",
    "cleanup",
    "monitoring",
    "mcp",
  ] as const,
});

const ActivityRef = builder.objectRef<Activity>("Activity").implement({
  description: "A single audit-log event in the active team's timeline.",
  fields: (t) => ({
    id: t.exposeID("id", { nullable: false }),
    teamId: t.exposeID("teamId", {
      description:
        "Null for an instance event, which every team lists to an instance admin only.",
    }),
    type: t.field({ type: ActivityTypeEnum, resolve: (a) => a.type }),
    message: t.exposeString("message", {
      description:
        "What happened, in the panel's language for a session and in English for an API token.",
    }),
    mentionAt: t.exposeInt("mentionAt", {
      nullable: true,
      description:
        "Experimental: where the App or database name starts in `message`, or null.",
    }),
    actor: t.exposeString("actor"),
    actorUserId: t.exposeID("actorUserId", { nullable: true }),
    actorUser: t.field({
      type: VarAuthorRef,
      nullable: true,
      resolve: (a) => a.actorUser,
    }),
    actorProvider: t.field({
      type: GitProviderKindEnum,
      nullable: true,
      description:
        "The git host `actor` is a login on, when a webhook push wrote this " +
        "row (`github`, `gitlab`, `bitbucket`, `gitea`). Null for a person on " +
        "this instance and for an actor with no host, like `system`.",
      resolve: (x) => x.actorProvider as never,
    }),
    actorExtension: t.exposeString("actorExtension", {
      nullable: true,
      description:
        "The slug of the extension that acted, beside `actor` it acted for. Null when no extension did.",
    }),
    appId: t.exposeID("appId", { nullable: true }),
    databaseId: t.exposeID("databaseId", { nullable: true }),
    createdAt: t.exposeString("createdAt"),
    cursor: t.string({ resolve: (a) => `${a.createdAt}|${a.seq}` }),
  }),
});

function parseCursor(
  cursor: string | null | undefined,
): { createdAt: string; seq: number } | undefined {
  if (!cursor) return undefined;
  const at = cursor.lastIndexOf("|");
  const seq = Number(cursor.slice(at + 1));
  if (at < 1 || !Number.isSafeInteger(seq)) return undefined;
  return { createdAt: cursor.slice(0, at), seq };
}

builder.queryFields((t) => ({
  activity: t.field({
    type: [ActivityRef],
    authScopes: { capability: "view_activity" },
    description: "Recent activity in the active team, newest first.",
    args: {
      limit: t.arg.int({
        required: false,
        description: "Rows per page, 1 to 200. Default 20.",
      }),
      cursor: t.arg.string({
        required: false,
        description: "The last row's `cursor`, to read the page after it.",
      }),
      actorUserIds: t.arg.idList({
        required: false,
        description: "Only these people. `system` picks what Deplo did itself.",
      }),
      types: t.arg({ type: [ActivityTypeEnum], required: false }),
      from: t.arg.string({
        required: false,
        description:
          "Only rows at or after this ISO 8601 date, like `2026-11-01` or `2026-11-01T09:00:00Z`.",
      }),
      to: t.arg.string({
        required: false,
        description: "Only rows before this ISO 8601 date.",
      }),
      resourceIds: t.arg.idList({
        required: false,
        description:
          "Only rows about these apps or databases, or the apps in these folders or projects.",
      }),
    },
    resolve: async (_r, a) => {
      const rows = await listActivity(a.limit ?? undefined, {
        actorUserIds: a.actorUserIds?.map(String),
        types: a.types as ActivityType[] | undefined,
        from: a.from ?? undefined,
        to: a.to ?? undefined,
        resourceIds: a.resourceIds?.map(String),
        cursor: parseCursor(a.cursor),
      });
      const locale = currentLocale();
      return rows.map((r) => localizeActivity(r, locale));
    },
  }),
}));
