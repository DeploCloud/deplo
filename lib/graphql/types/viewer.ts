import { builder } from "../builder";
import type { Capability, PublicUser } from "@/lib/types/identity";
import { CapabilityEnum, LocaleEnum } from "./enums";

export const ViewerRef = builder.objectRef<PublicUser>("Viewer").implement({
  description: "The authenticated principal for the current request.",
  fields: (t) => ({
    id: t.exposeID("id", { nullable: false }),
    email: t.exposeString("email"),
    username: t.exposeString("username"),
    name: t.exposeString("name"),
    role: t.exposeString("role"),
    isInstanceAdmin: t.exposeBoolean("isInstanceAdmin"),
    avatarColor: t.exposeString("avatarColor"),
    avatarUrl: t.exposeString("avatarUrl", {
      nullable: true,
      description:
        "Resolved profile picture: a chosen face or an uploaded image, else null for the monogram.",
    }),
    twoFactorEnabled: t.exposeBoolean("twoFactorEnabled", {
      description:
        "Whether this account has a verified second factor. Says only that one exists, never anything about it.",
    }),
    locale: t.field({
      type: LocaleEnum,
      nullable: true,
      description:
        "The language the panel speaks to this person, or null for automatic: the browser's language, then the instance default.",
      resolve: (u) => u.locale,
    }),
  }),
});

const ApiContextRef = builder
  .objectRef<{
    via: "cookie" | "token" | "anonymous";
    teamId: string | null;
    capabilities: Capability[];
  }>("ApiContext")
  .implement({
    fields: (t) => ({
      via: t.exposeString("via", {
        description: "`cookie`, `token` or `anonymous`.",
      }),
      teamId: t.exposeID("teamId", { nullable: true }),
      capabilities: t.field({
        type: [CapabilityEnum],
        resolve: (c) => c.capabilities,
      }),
    }),
  });

builder.queryFields((t) => ({
  me: t.field({
    type: ViewerRef,
    nullable: true,
    description:
      "The authenticated viewer, or null when unauthenticated. Works with a session cookie or an API token.",
    resolve: (_root, _args, ctx) => ctx.viewer,
  }),
  apiContext: t.field({
    type: ApiContextRef,
    description:
      "Diagnostic: how the request authenticated and the active team. Useful when testing token auth.",
    resolve: (_root, _args, ctx) => ({
      via: ctx.via,
      teamId: ctx.teamId,
      capabilities: ctx.capabilities,
    }),
  }),
}));
