import { test } from "node:test";
import assert from "node:assert/strict";
import { createTranslator } from "next-intl";

import { messagesFor } from "@/lib/i18n/catalog";
import { joinNames } from "@/lib/utils";
import { revokeDescription as describe } from "./revoke-copy";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "tokens.revoke",
});
const revokeDescription = (input: Parameters<typeof describe>[1]) =>
  describe(t, input);

const A = { id: "team_a", name: "Acme" };
const B = { id: "team_b", name: "Beta" };
const C = { id: "team_c", name: "Gamma" };

test("a credential that only reaches this team gets the plain sentence", () => {
  const text = revokeDescription({
    teams: [A],
    activeTeamId: A.id,
    scoped: true,
  });
  assert.match(
    text,
    /Every client using it loses access immediately, including/,
  );
  assert.doesNotMatch(text, /too/);
});

test("a multi-team token names the other teams it takes down", () => {
  const text = revokeDescription({
    teams: [A, B, C],
    activeTeamId: A.id,
    scoped: true,
  });
  assert.match(text, /loses access immediately, in Beta and Gamma too/);
  assert.doesNotMatch(text, /keeps working/);
});

test("revoking your own token from outside its reach names its teams too", () => {
  const text = revokeDescription({
    teams: [B, C],
    activeTeamId: A.id,
    scoped: true,
  });
  assert.match(text, /in Beta and Gamma too/);
});

test("an unscoped token has no stored teams to name", () => {
  const text = revokeDescription({
    teams: [],
    activeTeamId: A.id,
    scoped: false,
  });
  assert.match(
    text,
    /Every client using it loses access immediately, including/,
  );
});

test("joinNames reads like a sentence at every length", () => {
  assert.equal(joinNames([]), "");
  assert.equal(joinNames(["Acme"]), "Acme");
  assert.equal(joinNames(["Acme", "Beta"]), "Acme and Beta");
  assert.equal(joinNames(["Acme", "Beta", "Gamma"]), "Acme, Beta and Gamma");
});
