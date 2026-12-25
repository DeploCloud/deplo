import assert from "node:assert/strict";
import { test } from "node:test";
import { hosting } from "./host";
import { openPage } from "./page";

test("a number out of its range is told its range, in the person's numbers", async (t) => {
  const page = await openPage(t, hosting(), "settings");
  await page.set("maxWaitMinutes", "99");
  await page.press("Save");
  assert.equal(
    page.wrong("maxWaitMinutes"),
    "Enter a whole number from 1 to 60.",
  );
  await page.set("maxWaitMinutes", "20");
  await page.set("connectionLogDays", "0");
  await page.press("Save");
  assert.equal(page.wrong("maxWaitMinutes"), "");
  assert.equal(
    page.wrong("connectionLogDays"),
    "Enter a whole number from 1 to 3,650.",
  );
  await page.set("connectionLogDays", "90");
  await page.set("cpuOvercommit", "40");
  await page.press("Save");
  assert.equal(page.wrong("cpuOvercommit"), "Enter a number from 1 to 32.");
});

test("a field with a text of its own is told that text", async (t) => {
  const page = await openPage(t, hosting(), "email");
  await page.set("to", "nobody");
  await page.press("Send the test");
  assert.equal(page.wrong("to"), "Enter an email address.");
});
