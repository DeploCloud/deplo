import { builder } from "../builder";
import { GitProviderKindEnum } from "./enums";
import { VarAuthorRef } from "./env";
import { listActivity, localizeActivity } from "@/lib/data/activity";
import { currentLocale } from "@/lib/i18n/request-locale";
import type {
  Activity,
  ActivityChange,
  ActivityRun,
  ActivityRunStep,
  ActivityType,
} from "@/lib/types/activity";
import { listRunSteps } from "@/lib/data/activity-runs";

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
    "extension",
  ] as const,
});

const ActivityChangeRef = builder
  .objectRef<ActivityChange>("ActivityChange")
  .implement({
    description: "Beta: one thing an extension changed during a run.",
    fields: (t) => ({
      id: t.exposeID("id"),
      message: t.exposeString("message"),
      mentionAt: t.exposeInt("mentionAt", {
        nullable: true,
        description:
          "Where the App or database name starts in `message`, or null.",
      }),
      appId: t.exposeID("appId", { nullable: true }),
      databaseId: t.exposeID("databaseId", { nullable: true }),
    }),
  });

const ActivityRunRef = builder.objectRef<ActivityRun>("ActivityRun").implement({
  description: "Beta: one run of an extension.",
  fields: (t) => ({
    trigger: t.exposeString("trigger", {
      description:
        "`ui` (a person's click), `cron`, `event`, `webhook`, or `install` for what Deplo did to install, update or remove the extension.",
    }),
    action: t.exposeString("action", {
      description: "The extension's function or job that ran.",
    }),
    extensionName: t.exposeString("extensionName", { nullable: true }),
    iconUrl: t.exposeString("iconUrl", {
      nullable: true,
      description: "Null when the extension has no icon or is not active.",
    }),
    denied: t.exposeBoolean("denied", {
      description:
        "True when whoever clicked may not use the function: nothing ran.",
    }),
    failure: t.exposeString("failure", {
      nullable: true,
      description:
        "Why the run stopped: `crash`, `timeout`, `memory` or `exception`. Null when it did not fail.",
    }),
    error: t.exposeString("error", {
      nullable: true,
      description:
        "What the extension said when it failed. Only for a run of this team, or an instance admin.",
    }),
    label: t.exposeString("label", {
      nullable: true,
      description:
        "The label the extension gives `action`, in the panel's language for a session. Null when it has none.",
    }),
    changes: t.field({
      type: [ActivityChangeRef],
      description: "What the run changed, oldest first.",
      resolve: (r) => r.changes,
    }),
  }),
});

const ActivityRunStepRef = builder
  .objectRef<ActivityRunStep>("ActivityRunStep")
  .implement({
    description:
      "Beta: one thing an extension asked Deplo during a run, and the answer.",
    fields: (t) => ({
      id: t.exposeID("id"),
      action: t.exposeString("action"),
      target: t.exposeString("target", {
        nullable: true,
        description: "The id of what it asked about, when it named one.",
      }),
      allowed: t.exposeBoolean("allowed"),
      reason: t.exposeString("reason", {
        nullable: true,
        description: "Why Deplo said no, in English.",
      }),
      createdAt: t.exposeString("createdAt"),
    }),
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
        "Beta: where the App or database name starts in `message`, or null.",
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
    run: t.field({
      type: ActivityRunRef,
      nullable: true,
      description:
        "Beta: set on an `extension` entry, whose `id` reads its steps with `extensionRunSteps`.",
      resolve: (a) => a.run ?? null,
    }),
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
      extensions: t.arg.stringList({
        required: false,
        description:
          "Beta: only what these extensions did, by slug. A removed one keeps its rows.",
      }),
      runs: t.arg.boolean({
        required: false,
        description:
          "Beta: true for the runs of extensions alone, false for neither them nor what they changed. Everything when omitted.",
      }),
      instance: t.arg.boolean({
        required: false,
        description:
          "Beta: only what happened with no team. Empty for anyone but an instance admin.",
      }),
    },
    resolve: async (_r, a) => {
      const rows = await listActivity(a.limit ?? undefined, {
        actorUserIds: a.actorUserIds?.map(String),
        types: a.types as ActivityType[] | undefined,
        from: a.from ?? undefined,
        to: a.to ?? undefined,
        resourceIds: a.resourceIds?.map(String),
        extensions: a.extensions ?? undefined,
        instance: a.instance ?? undefined,
        runs: a.runs === true ? "only" : a.runs !== false,
        lang: currentLocale(),
        cursor: parseCursor(a.cursor),
      });
      const locale = currentLocale();
      return rows.map((r) => localizeActivity(r, locale));
    },
  }),
  extensionRunSteps: t.field({
    type: [ActivityRunStepRef],
    authScopes: { capability: "view_activity" },
    description:
      "Beta: what an extension asked in one run, in order; only the steps in the active team.",
    args: {
      runId: t.arg.id({ required: true }),
      instance: t.arg.boolean({
        required: false,
        description:
          "The steps with no team instead. Empty for anyone but an instance admin.",
      }),
    },
    resolve: (_r, a) => listRunSteps(String(a.runId), a.instance ?? false),
  }),
}));
