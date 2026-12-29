import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import {
  UpdateDeploConfirm,
  type UpdateOffer,
} from "@/components/settings/updates/update-deplo-confirm";

const draw = (offer: UpdateOffer) =>
  renderToStaticMarkup(
    withIntl(
      createElement(UpdateDeploConfirm, {
        offer,
        fleetTotal: 2,
        trigger: createElement("button", null, "Update"),
      }),
    ),
  );

describe("UpdateDeploConfirm", () => {
  test("offers Update for a release", () => {
    assert.match(draw({ updateAvailable: true, next: "v0.9.1" }), /Update/);
  });

  test("offers Update for developer mode's commit", () => {
    const dev = { sha: "abcdef1234", blocked: null };
    assert.match(draw({ updateAvailable: true, next: null, dev }), /Update/);
  });

  test("draws nothing when there is nothing to install", () => {
    assert.equal(draw({ updateAvailable: false, next: null }), "");
    const dev = { sha: "abcdef1234", blocked: "lint failed" };
    assert.equal(draw({ updateAvailable: true, next: null, dev }), "");
  });
});
