import { test } from "node:test";
import assert from "node:assert/strict";

import { assertComposeGiven, assertComposeSavable } from "./source-guards";
import { refusalError } from "../previews";
import { UserError, userError } from "../../i18n/user-error";
import { runWithLocale } from "../../i18n/request-locale";
import { deploImageMessage } from "../../deploy/deplo-image";
import { REPLICAS_DATA_MESSAGE } from "../../deploy/replicas";
import { externalMergeMessage } from "../../deploy/compose-lint/host-privileges";
import {
  interpolatedHostnameMessage,
  reservedNameMessage,
} from "../../deploy/compose-lint/networks";
import {
  refusalMessage,
  type PreviewRefusal,
} from "../../deploy/preview-lifecycle/fork-guard";
import {
  healthCheckIssue,
  healthCheckProblem,
} from "../../apps/health-check-model";
import { repoNameIssue, repoNameProblem } from "../../git/clone-source";
import {
  composeUpArgsIssue,
  validateComposeUpArgs,
} from "../../deploy/compose-args";

test("assertComposeGiven: a Compose App needs a compose file", () => {
  assert.throws(() => assertComposeGiven("compose", undefined), /compose file/);
  assert.throws(() => assertComposeGiven("compose", "  "), /compose file/);
  assert.doesNotThrow(() => assertComposeGiven("compose", "services: {}"));
  assert.doesNotThrow(() => assertComposeGiven("github", null));
});

test("a refused compose file reads in the panel's language and keeps English as its message", async () => {
  await runWithLocale("it", () =>
    assert.rejects(
      assertComposeSavable(
        "services:\n  traefik:\n    image: nginx\n    networks: [deplo]\nnetworks:\n  deplo: {}\n",
      ),
      (e: unknown) => {
        assert.ok(e instanceof UserError);
        assert.equal(e.message, reservedNameMessage("traefik"));
        assert.equal(
          e.localized,
          "`traefik` è un nome a cui risponde l'infrastruttura di Deplo, e il proxy lo cerca dentro la tua rete - due servizi con lo stesso nome si dividono il traffico. Rinomina il servizio, o il suo `hostname:` se è quello a usare il nome.",
        );
        return true;
      },
    ),
  );
});

// The panel and lib/deploy still word these in English: the keyed copy must say the same.
test("each keyed error says what the English it replaced said", () => {
  const same = (e: UserError, english: string | null) =>
    assert.equal(e.message, english);
  same(
    userError("apps.compose.reservedName", { name: "deplo" }),
    reservedNameMessage("deplo"),
  );
  same(
    userError("apps.compose.hostnameFromVariable", { service: "web" }),
    interpolatedHostnameMessage("web"),
  );
  same(
    userError("apps.compose.externalMerge", { key: "extends" }),
    externalMergeMessage("extends"),
  );
  same(userError("apps.replicas.keepsData"), REPLICAS_DATA_MESSAGE);
  same(
    userError("apps.image.deploNamespace", { image: "deplo/x" }),
    deploImageMessage("deplo/x", "deplo"),
  );
  same(
    userError("apps.image.deploVariable"),
    deploImageMessage("$X", "unknown"),
  );
  same(
    userError("apps.compose.deploNamespace", {
      service: "web",
      image: "deplo/x",
    }),
    deploImageMessage("deplo/x", "deplo", "Service `web`"),
  );
  same(
    userError("apps.compose.deploVariable", { service: "web" }),
    deploImageMessage("$X", "unknown", "Service `web`"),
  );
  const refusals: PreviewRefusal[] = [
    { kind: "previews-off" },
    { kind: "not-github" },
    { kind: "fork-denied" },
    { kind: "fork-host-reach" },
    { kind: "fork-inline-env" },
    { kind: "awaiting-approval" },
    { kind: "evicted", max: 3 },
  ];
  for (const r of refusals) same(refusalError(r), refusalMessage(r));

  const check = { type: "http", path: "/", port: null, command: null };
  for (const h of [
    { ...check, type: "command", intervalS: 5, timeoutS: 1, retries: 1 },
    { ...check, path: "x", intervalS: 5, timeoutS: 1, retries: 1 },
    { ...check, intervalS: 5, timeoutS: 5, retries: 1 },
  ] as never[])
    same(
      userError(`apps.healthCheck.${healthCheckIssue(h)!}`),
      healthCheckProblem(h),
    );
  for (const name of ["", "a b", "x.git"])
    same(
      userError(`apps.clone.repoName.${repoNameIssue(name)!}`),
      repoNameProblem(name),
    );
  for (const raw of [
    new Array(25).fill("--wait").join(" "),
    "up -d",
    `--${"x".repeat(200)}`,
    "--wait;ls",
    "-p other",
    "-pother",
  ]) {
    const issue = composeUpArgsIssue(raw)!;
    same(
      userError(`apps.composeArgs.${issue.id}`, issue),
      validateComposeUpArgs(raw),
    );
  }
});
