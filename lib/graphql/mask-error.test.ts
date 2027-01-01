import { test } from "node:test";
import assert from "node:assert/strict";

import { GraphQLError } from "graphql";

import { GithubLimitedError, installBucket } from "../github/limit";
import {
  AgentCronUnsupportedError,
  AgentOfflineError,
  AgentReleaseUnavailableError,
  AgentTooOldError,
} from "../infra/agent-client/errors";
import { TwoFactorRequiredError } from "../membership";
import { runWithLocale } from "../i18n/request-locale";
import { userError } from "../i18n/user-error";
import { ERROR_CODES, maskError, type ErrorCode } from "./mask-error";

test("GitHub's limit reaches the client with when to try again", () => {
  const until = new Date(Date.now() + 120_000).toISOString();
  const wrapped = new GraphQLError("x", {
    originalError: new GithubLimitedError(until, installBucket("i")),
  });
  const masked = maskError(wrapped);
  assert.match(
    masked.message,
    /GitHub App is used up\. It resets in 2 minutes/,
  );
  assert.deepEqual(masked.extensions, {
    code: "GITHUB_LIMITED",
    retryAt: until,
  });
});

test("a write whose routing alone failed says it is saved", () => {
  const params = { error: "server unreachable" };
  for (const error of [
    userError("api.routing.domainNotApplied", { done: "saved", ...params }),
    userError("api.routing.notApplied", params),
  ])
    assert.equal(maskError(error).extensions.saved, true);
  assert.ok(!("saved" in maskError(userError("notFound")).extensions));
});

test("an address that answered as a Deplo says so to the migration wizard", () => {
  const self = userError("migrations.report.connect.self");
  assert.equal(maskError(self).extensions.panel, "deplo");
  assert.ok(!("panel" in maskError(userError("notFound")).extensions));
});

test("every error carries a code from the closed set (API-10)", () => {
  const cases: [unknown, ErrorCode][] = [
    [new Error("Unauthorized"), "UNAUTHENTICATED"],
    [new Error("You don't have permission to deploy"), "FORBIDDEN"],
    [new Error("Only an instance admin can do that"), "FORBIDDEN"],
    [
      new TwoFactorRequiredError("team_a", { team: "Acme" }),
      "TWO_FACTOR_REQUIRED",
    ],
    [new Error("App not found"), "NOT_FOUND"],
    [new Error("Team name is required"), "BAD_INPUT"],
    [new Error("That domain is already in use"), "CONFLICT"],
    [new Error("Too many attempts. Try again later."), "RATE_LIMITED"],
    [new AgentOfflineError("srv_1"), "SERVER_UNREACHABLE"],
    [
      new AgentCronUnsupportedError("servers.agent.old.cron"),
      "SERVER_OUTDATED",
    ],
    [new AgentTooOldError("0.1.0"), "SERVER_OUTDATED"],
    [new AgentReleaseUnavailableError(), "UNAVAILABLE"],
    [
      Object.assign(new Error("connect ECONNREFUSED"), {
        code: "ECONNREFUSED",
      }),
      "INTERNAL",
    ],
  ];
  for (const [error, code] of cases) {
    const masked = maskError(
      new GraphQLError("x", { originalError: error as Error, path: ["app"] }),
    );
    assert.equal(masked.extensions.code, code, String(error));
    assert.deepEqual(masked.path, ["app"], "the path survives the mask");
    assert.ok(ERROR_CODES.includes(code));
  }
});

test("a GraphQL error raised on purpose keeps its message and gains a code", () => {
  const validation = maskError(new GraphQLError('Cannot query field "nope"'));
  assert.equal(validation.message, 'Cannot query field "nope"');
  assert.equal(validation.extensions.code, "BAD_INPUT");
  const ours = maskError(
    new GraphQLError("x", {
      originalError: new GraphQLError("Not authorized to resolve Query.apps", {
        extensions: { code: "UNAUTHENTICATED" },
      }),
    }),
  );
  assert.equal(ours.extensions.code, "UNAUTHENTICATED");
});

test("an unreachable or outdated server reads in the panel's language, coded from the English", () => {
  runWithLocale("it", () => {
    const offline = maskError(
      new GraphQLError("x", { originalError: new AgentOfflineError("srv_1") }),
    );
    assert.equal(
      offline.message,
      "Questo server è offline. Controlla che la macchina sia accesa e connessa a internet.",
    );
    assert.equal(offline.extensions.code, "SERVER_UNREACHABLE");
    const old = maskError(
      new GraphQLError("x", {
        originalError: new AgentCronUnsupportedError("servers.agent.old.cron"),
      }),
    );
    assert.match(old.message, /^L'agente di questo server è troppo vecchio/);
    assert.equal(old.extensions.code, "SERVER_OUTDATED");
  });
});
