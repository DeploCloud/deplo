import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import * as React from "react";
import { createTranslator } from "next-intl";

import { graphicSource, MigrationGraphic } from "./migration-graphic";
import { MARK_PATH } from "@/components/logo";
import { messagesFor } from "@/lib/i18n/catalog";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import {
  PICKABLE_KINDS,
  SOURCE_ART,
  SOURCE_KINDS,
  SWAP_HALF_MS,
  sourceCopy,
  stepDocs,
} from "./sources";

const html = (props: Parameters<typeof MigrationGraphic>[0]) =>
  renderToStaticMarkup(withIntl(React.createElement(MigrationGraphic, props)));

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "migrations.source",
});
const copyFor = (kind: Parameters<typeof sourceCopy>[1]) =>
  sourceCopy(t, kind, "Reveal secret values");

test("every mark is real path data, not a bad paste", () => {
  for (const [kind, art] of Object.entries(SOURCE_ART)) {
    assert.ok(art.paths.length > 0, kind);
    assert.ok(art.viewBox.split(/\s+/).length === 4, kind);
    for (const p of art.paths)
      assert.match(p.d, /^M/, `${kind}: ${p.d.slice(0, 12)}`);
  }
});

test("before the scan, nothing is named a product", () => {
  const unknown = copyFor(null).name;
  assert.notEqual(unknown, "Dokploy");
  assert.notEqual(unknown, "Coolify");
  assert.equal(copyFor("coolify").name, "Coolify");
  assert.equal(copyFor("dokploy").name, "Dokploy");
  assert.match(copyFor(null).tokenInfo, /Dokploy/);
  assert.match(copyFor(null).tokenInfo, /Coolify/);
});

test("before a source is picked, the illustration names no product", () => {
  const blank = html({ state: "connect" });
  assert.ok(blank.includes(SOURCE_ART.panel.paths[0].d));
  assert.equal(blank.includes(SOURCE_ART.dokploy.paths[0].d), false);
  assert.equal(blank.includes(SOURCE_ART.coolify.paths[0].d), false);
  assert.doesNotMatch(blank, /data-move="swap"|Dokploy|Coolify/);
});

test("inside Other panels, the illustration offers both marks until the scan names one", () => {
  const guessing = html({ state: "connect", kind: "unknown" });
  assert.ok(guessing.includes(SOURCE_ART.dokploy.paths[0].d));
  assert.ok(guessing.includes(SOURCE_ART.coolify.paths[0].d));

  const swaps = guessing.match(/data-move="swap"/g) ?? [];
  assert.equal(swaps.length, 2);
  assert.match(
    guessing,
    new RegExp(`data-move="swap" data-move-delay="-${SWAP_HALF_MS / 1000}"`),
  );

  assert.match(guessing, /A Dokploy or a Coolify server/);
});

test("Between Deplo shows Deplo, and the two marks appear only inside Other panels", () => {
  const at = (
    over: Partial<Parameters<typeof graphicSource>[0]>,
  ): ReturnType<typeof graphicSource> =>
    graphicSource({
      step: "source",
      view: "sources",
      path: "import",
      kind: null,
      resumed: false,
      ...over,
    });
  assert.equal(at({}), null);
  for (const view of ["direction", "out", "deplo"] as const)
    assert.equal(at({ view }), "deplo", view);
  assert.equal(at({ step: "connect", kind: "deplo" }), "deplo");
  assert.equal(at({ step: "connect", path: "move" }), "deplo");
  assert.equal(at({ step: "review", path: "move" }), "deplo");
  assert.equal(at({ view: "sources", path: "move" }), null);

  assert.equal(at({ step: "connect" }), "unknown");
  assert.equal(at({ step: "install", kind: "coolify" }), "coolify");
  assert.equal(at({ step: "review", resumed: true }), null);
});

test("the mark that lands is the one the scan found", () => {
  const coolify = html({ state: "install", kind: "coolify" });
  assert.ok(coolify.includes(SOURCE_ART.coolify.paths[0].d));
  assert.equal(coolify.includes(SOURCE_ART.dokploy.paths[0].d), false);
  assert.match(coolify, /from the Coolify server toward Deplo/);

  const dokploy = html({ state: "install", kind: "dokploy" });
  assert.ok(dokploy.includes(SOURCE_ART.dokploy.paths[0].d));
});

test("a layered mark is drawn in tokens, never a brand colour", () => {
  const coolify = html({ state: "install", kind: "coolify" });
  for (const tone of ["fill-border", "fill-ring", "fill-muted-foreground"])
    assert.match(coolify, new RegExp(tone));
  assert.doesNotMatch(coolify, /#8c52ff/);
  assert.doesNotMatch(coolify, /fill-opacity|fillOpacity/);
});

test("a switched-off mark drops its brand colour and its layering", () => {
  const done = html({ state: "done", kind: "coolify" });
  assert.doesNotMatch(done, /#8c52ff/);
  assert.doesNotMatch(done, /fill-opacity/);
  assert.match(done, /text-border/);
  assert.ok(done.includes(SOURCE_ART.coolify.paths[0].d));
});

test("the token help says a token reads one team", () => {
  for (const kind of [...SOURCE_KINDS, null]) {
    const copy = copyFor(kind);
    assert.match(
      copy.tokenInfo,
      new RegExp(`(one|second|only the) ${copy.teamLabel}`, "i"),
      String(kind),
    );
    assert.doesNotMatch(
      copy.tokenInfo,
      /whatever its owner can see/i,
      String(kind),
    );
    assert.ok(copy.teamLabel.length > 0, String(kind));
  }
});

test("a Deplo is only shown once the address turns out to be one", () => {
  const blank = html({ state: "connect", kind: "unknown" });
  assert.equal(blank.includes(MARK_PATH), true, "Deplo's own machine, right");
  assert.equal(
    (blank.match(/data-move="swap"/g) ?? []).length,
    PICKABLE_KINDS.length,
    "the guessing swap stays Dokploy and Coolify",
  );

  const deplo = html({ state: "install", kind: "deplo" });
  assert.equal(deplo.split(MARK_PATH).length - 1, 2, "both machines are Deplo");
  assert.match(deplo, /from the old Deplo server toward Deplo/);
  assert.equal(copyFor("deplo").name, "Deplo");
  assert.equal(copyFor("deplo").mention, "the other Deplo");
  assert.match(copyFor("deplo").tokenInfo, /Reveal secret values/);
  assert.equal(stepDocs("deplo", "changes"), "migration.deplo.changes");
});
