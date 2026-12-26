import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { DataCopyNotice } from "./data-copy-notice";

const notice = (props: { canRecopy: boolean; move?: boolean }) =>
  renderServerView(
    createElement(DataCopyNotice, {
      kind: "app",
      id: "prj_1",
      name: "shop",
      error: "no space left",
      canAccept: true,
      ...props,
    }),
  );

test("copying the data again is offered only to who may run it", () => {
  assert.match(notice({ canRecopy: true }), /Copy the data again/);
  assert.doesNotMatch(notice({ canRecopy: false }), /Copy the data again/);
  assert.doesNotMatch(
    notice({ canRecopy: true, move: true }),
    /Copy the data again/,
  );
});
