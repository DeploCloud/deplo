import { builder } from "../builder";
import { CapabilityEnum } from "./enums";
import { TeamQuotaRef } from "./quotas";
import {
  listInstanceTeamApps,
  listInstanceTeams,
  type InstanceAppDTO,
  type InstanceTeamDTO,
} from "@/lib/data/team-lifecycle/list";
import {
  reactivateTeam,
  setTeamSuspensionPayUrl,
  suspendTeam,
} from "@/lib/data/team-lifecycle/suspension";
import type { TeamSwitchResult } from "@/lib/data/team-lifecycle/running";
import {
  cancelAppClosure,
  closeApp,
  reactivateApp,
  setAppSuspensionPayUrl,
  suspendApp,
} from "@/lib/data/team-lifecycle/app-suspension";
import { setTeamDeleteWhenEmpty } from "@/lib/data/team-lifecycle/empty-team";
import {
  cancelTeamClosure,
  closeTeam,
  setTeamClosureGraceDays,
  teamClosureGraceDays,
} from "@/lib/data/team-lifecycle/closure";
import { setTeamCeiling } from "@/lib/data/team-lifecycle/ceiling";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { currentLocale } from "@/lib/i18n/request-locale";

const InstanceTeamRef = builder
  .objectRef<InstanceTeamDTO>("InstanceTeam")
  .implement({
    description: "A team on this instance, as staff see it.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      slug: t.exposeString("slug"),
      avatarUrl: t.exposeString("avatarUrl", { nullable: true }),
      memberCount: t.exposeInt("memberCount"),
      appCount: t.exposeInt("appCount"),
      databaseCount: t.exposeInt("databaseCount"),
      suspendedAt: t.exposeString("suspendedAt", {
        nullable: true,
        description: "When the team was suspended; null while it is active.",
      }),
      suspendedReason: t.exposeString("suspendedReason", { nullable: true }),
      suspendedPayUrl: t.exposeString("suspendedPayUrl", { nullable: true }),
      closesAt: t.exposeString("closesAt", {
        nullable: true,
        description:
          "When the team and everything in it is deleted; null unless it is closing.",
      }),
      closureHeld: t.exposeBoolean("closureHeld", {
        description:
          "The closure was set before this Deplo was copied to another, so it does not run here and closesAt does not apply. Cancel it and close again to run it here.",
      }),
      ceiling: t.field({
        type: [CapabilityEnum],
        nullable: true,
        description:
          "The most any member of the team can hold, owners included; null when nothing is cut.",
        resolve: (x) => x.ceiling,
      }),
      quota: t.field({
        type: TeamQuotaRef,
        nullable: true,
        description:
          "The team's limits, on a Deplo with Origin its plan; null when it has none.",
        resolve: (x) => x.quota,
      }),
      deleteWhenEmpty: t.exposeBoolean("deleteWhenEmpty", {
        description:
          "The team is deleted with its last App, and so is any member it leaves with no team.",
      }),
      smtpOpen: t.exposeBoolean("smtpOpen", {
        description: "Beta: whether the team's Apps may send mail on port 25.",
      }),
      pendingStops: t.exposeStringList("pendingStops", {
        description:
          "What a suspension of the team or one of its Apps has not stopped yet; Deplo keeps trying.",
      }),
    }),
  });

const InstanceAppRef = builder
  .objectRef<InstanceAppDTO>("InstanceApp")
  .implement({
    description: "An App of a team, as staff see it.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      slug: t.exposeString("slug"),
      productionUrl: t.exposeString("productionUrl", {
        nullable: true,
        description:
          "Where the App answers in production; null without a domain.",
      }),
      suspendedAt: t.exposeString("suspendedAt", { nullable: true }),
      suspendedReason: t.exposeString("suspendedReason", { nullable: true }),
      suspendedPayUrl: t.exposeString("suspendedPayUrl", { nullable: true }),
      closesAt: t.exposeString("closesAt", {
        nullable: true,
        description: "When the App is deleted; null unless it is closing.",
      }),
      closureHeld: t.exposeBoolean("closureHeld", {
        description:
          "The closure was set before this Deplo was copied to another, so it does not run here and closesAt does not apply. Cancel it and close again to run it here.",
      }),
      pendingStops: t.exposeStringList("pendingStops"),
    }),
  });

const SwitchFailureRef = builder
  .objectRef<TeamSwitchResult["failed"][number]>("TeamSwitchFailure")
  .implement({
    fields: (t) => ({
      kind: t.exposeString("kind"),
      name: t.exposeString("name"),
      error: t.string({
        resolve: (r) => localizeErrorText(currentLocale(), r.error),
      }),
    }),
  });

const SwitchResultRef = builder
  .objectRef<TeamSwitchResult>("TeamSwitchResult")
  .implement({
    description:
      "What could not be stopped or started; the team changed state anyway.",
    fields: (t) => ({
      failed: t.field({ type: [SwitchFailureRef], resolve: (x) => x.failed }),
    }),
  });

builder.queryFields((t) => ({
  instanceTeams: t.field({
    type: [InstanceTeamRef],
    authScopes: { instanceAdmin: true },
    description:
      "Beta: every team on this instance with its state and ceiling.",
    resolve: () => listInstanceTeams(),
  }),
  instanceTeamApps: t.field({
    type: [InstanceAppRef],
    authScopes: { instanceAdmin: true },
    description: "Beta: a team's Apps with their state.",
    args: { teamId: t.arg.id({ required: true }) },
    resolve: (_r, { teamId }) => listInstanceTeamApps(String(teamId)),
  }),
  teamClosureGraceDays: t.int({
    authScopes: { loggedIn: true },
    description:
      "Beta: the days a closing team or App waits before it is deleted.",
    resolve: () => teamClosureGraceDays(),
  }),
}));

builder.mutationFields((t) => ({
  suspendTeam: t.field({
    type: SwitchResultRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: stop every App and database of a team and make it read-only for its members.",
    args: {
      teamId: t.arg.id({ required: true }),
      reason: t.arg.string({ required: false }),
      payUrl: t.arg.string({
        required: false,
        description:
          "Where members go to pay, shown on their banner: an absolute https URL. Only on a Deplo with Origin.",
      }),
    },
    resolve: (_r, { teamId, reason, payUrl }) =>
      suspendTeam(String(teamId), reason, payUrl),
  }),
  reactivateTeam: t.field({
    type: SwitchResultRef,
    authScopes: { instanceAdmin: true },
    description: "Beta: lift a suspension and start again what was running.",
    args: { teamId: t.arg.id({ required: true }) },
    resolve: (_r, { teamId }) => reactivateTeam(String(teamId)),
  }),
  setTeamSuspensionPayUrl: t.boolean({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: change or remove the payment link of a suspended team. Only on a Deplo with Origin.",
    args: {
      teamId: t.arg.id({ required: true }),
      url: t.arg.string({ required: false }),
    },
    resolve: async (_r, { teamId, url }) => {
      await setTeamSuspensionPayUrl(String(teamId), url ?? null);
      return true;
    },
  }),
  closeTeam: t.string({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: suspend a team now and delete it once the grace period ends. Returns when.",
    args: {
      teamId: t.arg.id({ required: true }),
      reason: t.arg.string({ required: false }),
    },
    resolve: (_r, { teamId, reason }) => closeTeam(String(teamId), reason),
  }),
  cancelTeamClosure: t.boolean({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: keep a closing team. It stays suspended until it is reactivated.",
    args: { teamId: t.arg.id({ required: true }) },
    resolve: async (_r, { teamId }) => {
      await cancelTeamClosure(String(teamId));
      return true;
    },
  }),
  setTeamCeiling: t.field({
    type: [CapabilityEnum],
    nullable: true,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: the most any member of a team can hold, owners included. Null lifts it.",
    args: {
      teamId: t.arg.id({ required: true }),
      capabilities: t.arg({ type: [CapabilityEnum], required: false }),
    },
    resolve: (_r, { teamId, capabilities }) =>
      setTeamCeiling(String(teamId), capabilities ?? null),
  }),
  suspendApp: t.field({
    type: SwitchResultRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: stop one App and its previews and make it read-only for its team.",
    args: {
      appId: t.arg.id({ required: true }),
      reason: t.arg.string({ required: false }),
      payUrl: t.arg.string({
        required: false,
        description:
          "Where the team goes to pay, shown on the App's notice: an absolute https URL. Only on a Deplo with Origin.",
      }),
    },
    resolve: (_r, { appId, reason, payUrl }) =>
      suspendApp(String(appId), reason, payUrl),
  }),
  reactivateApp: t.field({
    type: SwitchResultRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: lift an App's suspension and start again what was running.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: (_r, { appId }) => reactivateApp(String(appId)),
  }),
  setAppSuspensionPayUrl: t.boolean({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: change or remove the payment link of a suspended App. Only on a Deplo with Origin.",
    args: {
      appId: t.arg.id({ required: true }),
      url: t.arg.string({ required: false }),
    },
    resolve: async (_r, { appId, url }) => {
      await setAppSuspensionPayUrl(String(appId), url ?? null);
      return true;
    },
  }),
  closeApp: t.string({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: suspend an App now and delete it once the grace period ends. Returns when.",
    args: {
      appId: t.arg.id({ required: true }),
      reason: t.arg.string({ required: false }),
    },
    resolve: (_r, { appId, reason }) => closeApp(String(appId), reason),
  }),
  cancelAppClosure: t.boolean({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: keep a closing App. It stays suspended until it is reactivated.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: async (_r, { appId }) => {
      await cancelAppClosure(String(appId));
      return true;
    },
  }),
  setTeamDeleteWhenEmpty: t.boolean({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: delete the team with its last App, as for a team made for its Apps alone. A standard Deplo only turns it off.",
    args: {
      teamId: t.arg.id({ required: true }),
      on: t.arg.boolean({ required: true }),
    },
    resolve: (_r, { teamId, on }) => setTeamDeleteWhenEmpty(String(teamId), on),
  }),
  setTeamClosureGraceDays: t.int({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: the days a closing team or App waits before it is deleted.",
    args: { days: t.arg.int({ required: true }) },
    resolve: (_r, { days }) => setTeamClosureGraceDays(days),
  }),
}));
