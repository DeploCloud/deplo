import { test } from "node:test";
import assert from "node:assert/strict";
import { createFormatter } from "next-intl";

import { formats } from "@/lib/i18n/format";
import { formatLogClock } from "./timeline-menu";

const it = formats(createFormatter({ locale: "it", onError: () => {} }), "it");
const at = (ms: number) => new Date(Date.now() - ms).toISOString();

test("a relative log time is in the reader's language", () => {
  const ago = (ms: number) =>
    formatLogClock(at(ms), "relative", it.timeAgoShort);
  assert.equal(ago(2 * 3_600_000), it.timeAgoShort(at(2 * 3_600_000)));
  assert.doesNotMatch(ago(2 * 3_600_000), /ago/);
  assert.equal(ago(-5 * 60_000), ago(0), "a server clock ahead reads as now");
});
