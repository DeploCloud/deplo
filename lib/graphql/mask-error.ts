import "server-only";

import { GraphQLError } from "graphql";

import { InstanceFrozenError } from "../data/deplo-move/freeze";
import { AppCreatedError } from "../data/apps/created-error";
import { GithubLimitedError } from "../github/limit";
import {
  AgentOutdatedError,
  AgentReleaseUnavailableError,
} from "../infra/agent-client/errors";
import { unreachableMessage } from "../infra/server-health";
import {
  PasswordChangeRequiredError,
  TwoFactorRequiredError,
} from "../membership";
import { TeamUnavailableError } from "../team-path";
import { currentLocale } from "../i18n/request-locale";
import { localizeErrorText } from "../i18n/error-match";
import { translateError, UserError } from "../i18n/user-error";

const NOT_APPLIED = new Set<string>([
  "api.routing.domainNotApplied",
  "api.routing.notApplied",
]);

const SAID_BY_DEPLO =
  /^migrations\.(deplo\.|detect\.(deploRefused|isDeplo)$|report\.connect\.self$)/;

// The closed set a client may branch on; the message is not contract.
// https://deplo.build/docs/api-reference/conventions#errors
export const ERROR_CODES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "TWO_FACTOR_REQUIRED",
  "NOT_FOUND",
  "BAD_INPUT",
  "CONFLICT",
  "RATE_LIMITED",
  "SERVER_UNREACHABLE",
  "SERVER_OUTDATED",
  "GITHUB_LIMITED",
  "UNAVAILABLE",
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

// A `.code` means Drizzle, pg or gRPC built it: those carry SQL, bound params or a dial address.
function isInternalError(e: unknown): boolean {
  if (!(e instanceof Error)) return true;
  if (e.name === "DrizzleQueryError" || e.message.startsWith("Failed query:"))
    return true;
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" || typeof code === "number";
}

export function userFacingMessage(error: unknown): string | null {
  if (error instanceof GraphQLError) {
    const orig = error.originalError;
    if (!orig || orig instanceof GraphQLError) return error.message;
    error = orig;
  }
  if (error instanceof UserError) return error.localized;
  const unreachable = unreachableMessage(error, currentLocale());
  if (unreachable) return unreachable;
  if (error instanceof Error && !isInternalError(error))
    return localizeErrorText(currentLocale(), error.message);
  return null;
}

export function safeMessage(error: unknown): string {
  const msg = userFacingMessage(error);
  if (msg != null) return msg;
  console.error("[graphql] masked internal error:", error);
  return translateError(currentLocale(), "generic");
}

const UNAUTHENTICATED_TEXT =
  /^(Unauthorized|Not signed in|Not authenticated)\b/;
const FORBIDDEN_TEXT =
  /^(You don't have permission|Only (an?|the|its) |This (API )?token |An API token can't|Your role only reaches|Not authorized to resolve)/;
const CONFLICT_TEXT = /\b(already|is taken|in use)\b/i;

// ponytail: reads the message where no error class says more; a typed error per code if this list grows.
export function errorCode(error: unknown): ErrorCode {
  if (error instanceof TwoFactorRequiredError) return "TWO_FACTOR_REQUIRED";
  if (
    error instanceof TeamUnavailableError ||
    error instanceof PasswordChangeRequiredError
  )
    return "FORBIDDEN";
  if (error instanceof GithubLimitedError) return "GITHUB_LIMITED";
  if (
    error instanceof InstanceFrozenError ||
    error instanceof AgentReleaseUnavailableError
  )
    return "UNAVAILABLE";
  if (error instanceof AgentOutdatedError) return "SERVER_OUTDATED";
  if (unreachableMessage(error)) return "SERVER_UNREACHABLE";
  if (isInternalError(error)) return "INTERNAL";
  const message = (error as Error).message;
  if (UNAUTHENTICATED_TEXT.test(message)) return "UNAUTHENTICATED";
  if (/^Too many attempts/.test(message)) return "RATE_LIMITED";
  if (FORBIDDEN_TEXT.test(message)) return "FORBIDDEN";
  if (/\bnot found\b/i.test(message)) return "NOT_FOUND";
  if (CONFLICT_TEXT.test(message)) return "CONFLICT";
  return "BAD_INPUT";
}

export function maskError(error: unknown): GraphQLError {
  const at =
    error instanceof GraphQLError
      ? {
          nodes: error.nodes,
          source: error.source,
          positions: error.positions,
          path: error.path,
        }
      : {};
  const cause = error instanceof GraphQLError ? error.originalError : error;
  // Raised on purpose (yoga's own, or ours): keeps its message and extensions, and gets a code from the set.
  if (
    error instanceof GraphQLError &&
    (!cause || cause instanceof GraphQLError)
  ) {
    const own = (cause as GraphQLError | undefined) ?? error;
    const code = ERROR_CODES.includes(own.extensions.code as ErrorCode)
      ? own.extensions.code
      : "BAD_INPUT";
    return new GraphQLError(own.message, {
      ...at,
      extensions: { ...own.extensions, code },
    });
  }
  if (cause instanceof TeamUnavailableError)
    return new GraphQLError(cause.message, {
      ...at,
      extensions: { code: "FORBIDDEN", http: { status: 403 } },
    });
  // Says when to try again, so a button can wait for it instead of asking GitHub again.
  if (cause instanceof GithubLimitedError)
    return new GraphQLError(cause.localized, {
      ...at,
      extensions: { code: "GITHUB_LIMITED", retryAt: cause.until },
    });
  return new GraphQLError(safeMessage(error), {
    ...at,
    extensions: {
      code: errorCode(cause),
      // The write is in and only the live routing failed: asking again would answer "already there".
      ...(cause instanceof UserError && NOT_APPLIED.has(cause.key)
        ? { saved: true }
        : {}),
      // The address answered as a Deplo, so the wizard does not ask which panel it is.
      ...(cause instanceof UserError && SAID_BY_DEPLO.test(cause.key)
        ? { panel: "deplo" }
        : {}),
      // The page opens the App that was made, instead of leaving a form that would make another.
      ...(cause instanceof AppCreatedError ? { appSlug: cause.app.slug } : {}),
    },
  });
}
