import "server-only";

import { createYoga, type Plugin } from "graphql-yoga";
import { maxDepthPlugin } from "@escape.tech/graphql-armor-max-depth";
import { maxAliasesPlugin } from "@escape.tech/graphql-armor-max-aliases";
import { costLimitPlugin } from "@escape.tech/graphql-armor-cost-limit";
import { schema } from "./schema";
import { buildContext, type GraphQLContext } from "./context";
import { maskError } from "./mask-error";
import { whileTokenLives } from "./token-streams";
import { getOperationAST } from "graphql";
import { runWithIdentity } from "@/lib/auth/request-context";
import { withoutRequestCache } from "@/lib/request-cache";
import { runWithLocale } from "@/lib/i18n/request-locale";

const identityPlugin: Plugin<GraphQLContext> = {
  onExecute({ args, setExecuteFn, executeFn }) {
    const identity = (args.contextValue as GraphQLContext).identity;
    if (!identity) return;
    setExecuteFn((execArgs) =>
      runWithIdentity(identity, () => executeFn(execArgs)),
    );
  },
  onSubscribe({ args, setSubscribeFn, subscribeFn }) {
    const identity = (args.contextValue as GraphQLContext).identity;
    if (!identity) return;
    const wrap = <R>(fn: () => R) => runWithIdentity(identity, fn);
    setSubscribeFn(async (subArgs) => {
      const result = await wrap(() => subscribeFn(subArgs));
      if (!isAsyncIterable(result)) return result;
      const live = await wrap(() => whileTokenLives(identity.userId!, result));
      return perTick(live, wrap);
    });
  },
};

// A panel session reads its errors in its own language; a token keeps English.
const localePlugin: Plugin<GraphQLContext> = {
  onExecute({ args, setExecuteFn, executeFn }) {
    const locale = (args.contextValue as GraphQLContext).locale;
    if (!locale) return;
    setExecuteFn((execArgs) =>
      runWithLocale(locale, () => executeFn(execArgs)),
    );
  },
  onSubscribe({ args, setSubscribeFn, subscribeFn }) {
    const locale = (args.contextValue as GraphQLContext).locale;
    if (!locale) return;
    const wrap = <R>(fn: () => R) => runWithLocale(locale, fn);
    setSubscribeFn(async (subArgs) => {
      const result = await wrap(() => subscribeFn(subArgs));
      return isAsyncIterable(result) ? perTick(result, wrap) : result;
    });
  },
};

const uncachedWrites: Plugin<GraphQLContext> = {
  onExecute({ args, setExecuteFn, executeFn }) {
    const op = getOperationAST(args.document, args.operationName)?.operation;
    if (op !== "mutation") return;
    setExecuteFn((execArgs) => withoutRequestCache(() => executeFn(execArgs)));
  },
  onSubscribe({ setSubscribeFn, subscribeFn }) {
    setSubscribeFn(async (subArgs) => {
      const result = await withoutRequestCache(() => subscribeFn(subArgs));
      return isAsyncIterable(result)
        ? perTick(result, withoutRequestCache)
        : result;
    });
  },
};

function isAsyncIterable(v: unknown): v is AsyncIterable<unknown> {
  return (
    typeof (v as AsyncIterable<unknown>)?.[Symbol.asyncIterator] === "function"
  );
}

// The wrap is re-applied around every TICK, not only around the iterator's creation.
function perTick<T>(
  source: AsyncIterable<T>,
  wrap: <R>(fn: () => R) => R,
): AsyncIterableIterator<T> {
  const it = source[Symbol.asyncIterator]() as AsyncIterator<T>;
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next: (...a) => wrap(() => it.next(...a)),
    return: it.return ? (v?: unknown) => wrap(() => it.return!(v)) : undefined,
    throw: it.throw ? (e?: unknown) => wrap(() => it.throw!(e)) : undefined,
  } as AsyncIterableIterator<T>;
}

// A POST must be JSON: a cross-site form could otherwise post a mutation with the session cookie.
const requireJsonPost: Plugin = {
  onRequest({ request, endResponse, fetchAPI }) {
    if (request.method !== "POST") return;
    const type = request.headers.get("content-type") ?? "";
    if (type.split(";")[0].trim().toLowerCase() === "application/json") return;
    endResponse(
      new fetchAPI.Response(
        JSON.stringify({
          errors: [
            {
              message:
                "A GraphQL request must be sent as application/json. Set `Content-Type: application/json`.",
            },
          ],
        }),
        { status: 415, headers: { "content-type": "application/json" } },
      ),
    );
  },
};

// The MCP passthrough validates against these too (lib/mcp/execute.ts).
export const QUERY_LIMITS = { depth: 12, aliases: 30, cost: 5000 } as const;

export const yoga = createYoga({
  schema,
  graphqlEndpoint: "/api/graphql",
  // Same-origin panel: reflecting an Origin with credentials would let any site use the cookie.
  cors: false,
  context: ({ request }) => buildContext(request),
  plugins: [
    requireJsonPost,
    identityPlugin,
    localePlugin,
    uncachedWrites,
    maxDepthPlugin({ n: QUERY_LIMITS.depth }),
    maxAliasesPlugin({ n: QUERY_LIMITS.aliases }),
    costLimitPlugin({ maxCost: QUERY_LIMITS.cost }),
  ],
  maskedErrors: { maskError },
  fetchAPI: { Response },
  graphiql: process.env.NODE_ENV === "development" && {
    title: "Deplo API",
    defaultQuery: /* GraphQL */ `
      # Welcome to the Deplo GraphQL API.
      # Browser requests use your session cookie automatically.
      # External clients send:  Authorization: Bearer deplo_xxx
      query Me {
        me {
          id
          username
          name
          role
          isInstanceAdmin
        }
        apiContext {
          via
          teamId
        }
      }
    `,
  },
});
