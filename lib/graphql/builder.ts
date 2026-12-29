import SchemaBuilder from "@pothos/core";
import ScopeAuthPlugin from "@pothos/plugin-scope-auth";
import { GraphQLError } from "graphql";
import { JSONResolver } from "graphql-scalars";
import type { GraphQLContext } from "./context";
import type { Capability } from "@/lib/types/identity";
import { suspendedRefusal } from "./suspension-first";

export const builder = new SchemaBuilder<{
  Context: GraphQLContext;
  Scalars: {
    ID: { Input: string; Output: string | number };
    JSON: { Input: unknown; Output: unknown };
  };
  AuthScopes: {
    loggedIn: boolean;
    capability: Capability;
    instanceAdmin: boolean;
  };
}>({
  plugins: [ScopeAuthPlugin],
  scopeAuth: {
    authScopes: (ctx) => ({
      loggedIn: !!ctx.viewer,
      capability: (cap: Capability) => ctx.capabilities.includes(cap),
      // Instance admin is opt-in PER TOKEN, never inherited from the person holding it.
      instanceAdmin:
        !!ctx.viewer?.isInstanceAdmin &&
        (!ctx.identity?.token || ctx.identity.token.instanceAdmin),
    }),
    unauthorizedError: (_parent, ctx, info, result) =>
      suspendedRefusal(ctx, info, result.failure) ??
      new GraphQLError(result.message, {
        extensions: { code: ctx.viewer ? "FORBIDDEN" : "UNAUTHENTICATED" },
      }),
  },
});

builder.addScalarType("JSON", JSONResolver);

builder.queryType({});
builder.mutationType({});
