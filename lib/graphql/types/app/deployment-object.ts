import { builder } from "../../builder";
import { VarAuthorRef } from "../env";
import {
  CommitSignatureEnum,
  DeploymentEnvironmentEnum,
  DeploymentStatusEnum,
  GitProviderKindEnum,
} from "../enums";
import {
  getLogs,
  getQueuePosition,
} from "@/lib/data/deployments/build-progress";
import { rollbackModeFor } from "@/lib/data/deployments/rollback";
import { screenshotCapturedAt } from "@/lib/data/deployments/screenshot";
import type { Deployment, LogLine } from "@/lib/types/deployment";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { currentLocale } from "@/lib/i18n/request-locale";

const LogLevelEnum = builder.enumType("LogLevel", {
  values: ["info", "warn", "error", "debug", "command", "success"] as const,
});

const LogLineRef = builder.objectRef<LogLine>("LogLine").implement({
  fields: (t) => ({
    ts: t.exposeString("ts"),
    level: t.field({
      type: LogLevelEnum,
      resolve: (x) => x.level,
    }),
    text: t.exposeString("text"),
  }),
});

export const DeploymentRef = builder
  .objectRef<
    Deployment & { canRollback?: boolean; rollbackRebuilds?: boolean }
  >("Deployment")
  .implement({
    description: "A single build + release of an app.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      appId: t.exposeID("appId"),
      status: t.field({ type: DeploymentStatusEnum, resolve: (d) => d.status }),
      environment: t.field({
        type: DeploymentEnvironmentEnum,
        resolve: (d) => d.environment,
      }),
      previewId: t.exposeID("previewId", {
        nullable: true,
        description:
          "The pull request preview this build belongs to, or null for production.",
      }),
      prNumber: t.exposeInt("prNumber", {
        nullable: true,
        description:
          "The pull request number, denormalized so it survives the preview " +
          "itself being reaped. Null for a production build.",
      }),
      deployKey: t.exposeString("deployKey", {
        description:
          "The stack this build owns: the app slug for production, " +
          "`<slug>__pr-<n>` for a pull request preview.",
      }),
      commitSha: t.exposeString("commitSha"),
      commitMessage: t.exposeString("commitMessage"),
      commitAuthor: t.exposeString("commitAuthor"),
      commitSignature: t.field({
        type: CommitSignatureEnum,
        nullable: true,
        description:
          "GitHub's verdict on the commit's signature. Null when it is " +
          "unsigned, or the repository is not on GitHub.",
        resolve: (d) => d.commitSignature,
      }),
      branch: t.exposeString("branch"),
      url: t.exposeString("url"),
      createdAt: t.exposeString("createdAt"),
      startedAt: t.exposeString("startedAt", {
        nullable: true,
        description:
          "When the build was claimed off the queue and started running - the " +
          "origin `buildDurationMs` is measured from, and what a live build " +
          "timer counts up from. Null while still queued.",
      }),
      waitUntil: t.exposeString("waitUntil", {
        nullable: true,
        description:
          "While `queued` because GitHub held it up: when the queue starts it again by itself. A cancel drops the wait.",
      }),
      waitReason: t.string({
        nullable: true,
        description: "What GitHub said when it held this deployment up.",
        resolve: (r) =>
          r.waitReason && localizeErrorText(currentLocale(), r.waitReason),
      }),
      readyAt: t.exposeString("readyAt", { nullable: true }),
      buildDurationMs: t.exposeInt("buildDurationMs", { nullable: true }),
      creator: t.exposeString("creator"),
      creatorUser: t.field({
        type: VarAuthorRef,
        nullable: true,
        resolve: (d) => d.creatorUser,
      }),
      creatorProvider: t.field({
        type: GitProviderKindEnum,
        nullable: true,
        description:
          "The git host `creator` is a login on, when a webhook push started " +
          "this build (`github`, `gitlab`, `bitbucket`, `gitea`). Null when " +
          "somebody on this instance ran it.",
        resolve: (x) => x.creatorProvider as never,
      }),
      rollbackOf: t.exposeID("rollbackOf", {
        nullable: true,
        description:
          "Set when this deploy was a rollback: the deployment it went back to, " +
          "whose image it re-ran or whose commit it rebuilt. Null otherwise.",
      }),
      canRollback: t.field({
        type: "Boolean",
        description:
          "This app can be put back on this deployment: it succeeded, it is not " +
          "the one already running, and either its image is still on the app's " +
          "current server or its commit can be rebuilt (see `rollbackRebuilds`).",
        resolve: async (d) =>
          d.canRollback !== undefined
            ? d.canRollback
            : (await rollbackModeFor(d)) !== null,
      }),
      rollbackRebuilds: t.field({
        type: "Boolean",
        description:
          "Rolling back to this deployment rebuilds its commit, because its image " +
          "is no longer kept on the server. Takes minutes instead of seconds.",
        resolve: async (d) =>
          d.rollbackRebuilds !== undefined
            ? d.rollbackRebuilds
            : (await rollbackModeFor(d)) === "rebuild",
      }),
      logs: t.field({
        type: [LogLineRef],
        authScopes: { capability: "view_logs" },
        description:
          "Build logs for this deployment (most recent lines, capped). With " +
          "`after`, only the lines after that many, oldest first.",
        args: { after: t.arg.int({ required: false }) },
        resolve: (d, { after }) =>
          after == null
            ? getLogs(d.id).then((lines) => lines.slice(-5000))
            : getLogs(d.id, after).then((lines) => lines.slice(0, 5000)),
      }),
      screenshotAt: t.field({
        type: "String",
        nullable: true,
        description:
          "When Deplo last took this deployment's picture, or null when it has " +
          "none (still building, the site failed to load, or screenshots are off).",
        resolve: (d) => screenshotCapturedAt(d.id),
      }),
      queuePosition: t.field({
        type: "Int",
        nullable: true,
        description:
          "1-based position in the owning server's build queue while this " +
          "deployment is `queued` (1 = next to build); null once it starts " +
          "building or finishes.",
        resolve: (d) => getQueuePosition(d.id),
      }),
    }),
  });
