import assert from "node:assert/strict";
import { test } from "node:test";
import { bays } from "../src/shared/world";
import { aCustomer, hosting } from "./host";
import { openPage } from "./page";
import { seed } from "./sold";

test("on a phone each value of a table keeps its column's name, and a screen reader its table", async (t) => {
  const host = hosting();
  await seed(host, { customers: [aCustomer()] });
  const { body } = await openPage(t, host, "customers");
  const names = body.all("th").map((c) => c.textContent);
  assert.ok(names.length > 1);
  assert.deepEqual(
    body.all("td").map((c) => c.getAttribute("data-label")),
    names,
  );
  // Drawn as cards, a table loses its own roles: these stay.
  const role = (tag: string) => (body.all(tag)[0] as { role?: string }).role;
  assert.deepEqual(["table", "thead", "tbody", "tr", "th", "td"].map(role), [
    "table",
    "rowgroup",
    "rowgroup",
    "row",
    "columnheader",
    "cell",
  ]);
});

test("a column with no name, the one of the buttons, writes no label", async (t) => {
  const { body } = await openPage(t, hosting(), "ips");
  const buttons = body.all("td").filter((c) => c.all(".end").length);
  assert.ok(buttons.length);
  for (const cell of buttons)
    assert.equal(cell.getAttribute("data-label"), null);
});

test("the server of the overview shows every kind of service, and never more than it holds", () => {
  assert.deepEqual(
    bays([
      ["active", 2],
      ["coming", 0],
      ["stopped", 1],
    ]),
    ["active", "active", "stopped"],
  );
  const full = bays([
    ["active", 5000],
    ["coming", 1],
    ["stopped", 1],
  ]);
  assert.ok(full.length > 20 && full.length <= 25, `${full.length}`);
  assert.ok(full.includes("coming") && full.includes("stopped"));
});
