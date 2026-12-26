import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { ConsentRefusal } from "./consent-refusal";

const drawn = (clientName?: string) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as AppRouterInstance },
      createElement(
        PathnameContext.Provider,
        { value: "/oauth/consent" },
        withIntl(
          createElement(ConsentRefusal, {
            clientName,
            title: "Refused",
            detail: "Start again.",
          }),
        ),
      ),
    ),
  );

test("a refusal says nothing was connected, naming the app when it is known", () => {
  assert.match(drawn(), /Nothing has been connected\. Start again\./);
  assert.match(
    drawn("Acme CLI"),
    /Acme CLI has not been given any access\. Start again\./,
  );
  assert.match(drawn(), /href="\/"/);
});
