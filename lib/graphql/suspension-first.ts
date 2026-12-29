import "server-only";

import {
  defaultFieldResolver,
  GraphQLError,
  type GraphQLFieldResolver,
  type GraphQLResolveInfo,
  type GraphQLSchema,
} from "graphql";
import {
  AuthScopeFailureType,
  ForbiddenError,
  type AuthFailure,
} from "@pothos/plugin-scope-auth";

import { SUSPENDED_READS } from "@/lib/data/team-lifecycle/bounds";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { translateError } from "@/lib/i18n/user-error";
import type { Capability } from "@/lib/types/identity";
import type { GraphQLContext } from "./context";

function refusesWrite(f: AuthFailure): boolean {
  if (f.kind === AuthScopeFailureType.AuthScope)
    return (
      f.scope === "capability" &&
      !SUSPENDED_READS.includes(f.parameter as Capability)
    );
  return "failures" in f && f.failures.some(refusesWrite);
}

/** DEP-279: a write refused in a suspended team says the team is suspended, not that the role lacks it. */
export function suspendedRefusal(
  ctx: GraphQLContext,
  info: GraphQLResolveInfo,
  failure: AuthFailure,
): GraphQLError | null {
  if (!ctx.teamSuspended || info.parentType.name !== "Mutation") return null;
  if (!refusesWrite(failure)) return null;
  return new GraphQLError(
    translateError(ctx.locale ?? DEFAULT_LOCALE, "teams.suspended.readOnly"),
    { extensions: { code: "FORBIDDEN" } },
  );
}

// A field's own refusal message skips the builder's, so the suspension is put back ahead of it here.
export function suspensionFirst(schema: GraphQLSchema): GraphQLSchema {
  const fields = schema.getMutationType()?.getFields() ?? {};
  for (const field of Object.values(fields)) {
    const resolve: GraphQLFieldResolver<unknown, GraphQLContext> =
      field.resolve ?? defaultFieldResolver;
    field.resolve = async function (this: unknown, source, args, ctx, info) {
      try {
        return await resolve.call(this, source, args, ctx, info);
      } catch (e) {
        throw (
          (e instanceof ForbiddenError &&
            suspendedRefusal(ctx, info, e.result)) ||
          e
        );
      }
    };
  }
  return schema;
}
