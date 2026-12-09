import { test } from "node:test";
import assert from "node:assert/strict";
import { createTranslator } from "next-intl";

import { messagesFor } from "./i18n/catalog";
import { domainRoutingWarning } from "./domain-issues";

// What the English screen reads, so the assertions stay in words.
const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "domains.routing",
});

test("valid DNS still warns when a Compose domain has no usable service", () => {
  for (const service of [undefined, "", "removed", "deplo"]) {
    assert.ok(domainRoutingWarning({ service }, true, ["web"]));
  }
  assert.equal(domainRoutingWarning({ service: "web" }, true, ["web"]), null);
  assert.equal(domainRoutingWarning({ service: "web" }, true, []), null);
  assert.equal(domainRoutingWarning({}, false, []), null);
});

test("each warning says which container and why nothing serves the domain", () => {
  const say = (service: string | undefined) => {
    const w = domainRoutingWarning({ service }, true, ["web"])!;
    return t(w.key, { service: w.service });
  };
  assert.match(say(""), /doesn't name a container/);
  assert.match(say("deplo"), /“deplo” is a name Deplo's own network uses/);
  assert.match(say("removed"), /no container “removed” any more/);
});
