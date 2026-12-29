import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createFormatter, NextIntlClientProvider } from "next-intl";

import { formats, useFormats } from "./format";

// No time zone in tests either, as in the panel.
const quiet = () => {};
const en = formats(createFormatter({ locale: "en", onError: quiet }), "en");
const it = formats(createFormatter({ locale: "it", onError: quiet }), "it");
const ago = (ms: number) => new Date(Date.now() - ms);
const H = 3_600_000;

describe("i18n formats", () => {
  test("relative times follow the reader's language", () => {
    assert.equal(en.timeAgo(ago(2 * H)), "2 hours ago");
    assert.equal(it.timeAgo(ago(2 * H)), "2 ore fa");
    assert.equal(en.timeAgoShort(ago(8 * H)), "8h ago");
    assert.equal(en.timeAgoShort(ago(26 * H)), "1d ago");
    assert.equal(en.timeAgoShort(new Date(Date.now() + 3 * 60_000)), "in 3m");
  });

  test("a page is written against its own time, not the clock", () => {
    const At = () => useFormats().timeAgo("2026-01-01T00:00:00Z");
    const now = new Date("2026-01-01T00:00:15Z");
    const page = {
      locale: "en" as const,
      messages: {},
      now,
      children: createElement(At),
    };
    assert.equal(
      renderToStaticMarkup(createElement(NextIntlClientProvider, page)),
      "15 seconds ago",
    );
  });

  test("an uptime is a duration, capped at days", () => {
    assert.equal(en.since(ago(3 * H + 60_000)), "3h");
    assert.equal(en.since(ago(45 * 24 * H)), "45d");
    assert.equal(en.since(ago(500)), "0s");
  });

  test("dates and lists are written the reader's way", () => {
    assert.match(
      en.dateTime("2026-08-22T03:00:00Z"),
      /^\w{3} \d{1,2}, \d{2}:\d{2}/,
    );
    assert.match(
      it.dateTime("2026-08-22T03:00:00Z"),
      /^\d{1,2} ago, \d{2}:\d{2}$/,
    );
    assert.equal(en.list(["Acme", "Beta", "Gamma"]), "Acme, Beta, and Gamma");
    assert.equal(it.list(["Acme", "Beta"]), "Acme e Beta");
    assert.equal(en.date("2026-08-22T12:00:00Z"), "8/22/2026");
    assert.equal(it.date("2026-08-22T12:00:00Z"), "22/08/2026");
  });

  test("sizes use the reader's decimal mark", () => {
    assert.equal(en.size(1536), "1.5 KB");
    assert.equal(it.size(1536), "1,5 KB");
    assert.equal(en.size(512), "512 B");
    assert.equal(en.size(200 * 1024 ** 2), "200 MB");
    assert.equal(it.bytes(1536), "1,5 KiB");
    assert.equal(en.fixed(12, 1), "12.0");
    assert.equal(it.fixed(0.456, 2), "0,46");
  });

  test("junk input prints nothing", () => {
    for (const f of [
      en.timeAgo,
      en.timeAgoShort,
      en.since,
      en.dateTime,
      en.date,
      en.full,
    ])
      assert.equal(f("not a date"), "");
    assert.equal(en.size(NaN), "");
    assert.equal(en.bytes(NaN), "");
  });
});
