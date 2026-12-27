import { test } from "node:test";
import assert from "node:assert/strict";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { LoadFailed } from "@/components/shared/load-failed";
import { VariablesTabs } from "./variables-tabs";

test("a member who does not reach the whole team gets no Shared tab", () => {
  const limited = renderServerView(<VariablesTabs all="rows" shared={false} />);
  assert.match(limited, /rows/);
  assert.doesNotMatch(limited, /role="tab"/);
  const whole = renderServerView(<VariablesTabs all="rows" shared={null} />);
  assert.equal(whole.match(/role="tab"/g)?.length, 2);
});

test("a list that could not be read says why and offers to try again", () => {
  const html = renderServerView(
    <LoadFailed error="The server is offline." onRetry={() => {}} />,
  );
  assert.match(html, /The server is offline\./);
  assert.match(html, />Try again</);
});
