import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import { captureFetch, type FetchCapture } from "./fetch-capture-test-helpers";
import { sendToChannel, type AlertMessage } from "./channels";

let capture: FetchCapture | null = null;
afterEach(() => capture?.restore());

const long: AlertMessage = {
  key: "deployment_failed",
  title: "t".repeat(300),
  body: "b".repeat(5_000),
  url: "https://deplo.acme.com/alpha/apps/api",
  ts: "2026-12-26T00:00:00.000Z",
};

test("a text longer than Discord takes is cut", async () => {
  capture = captureFetch();
  await sendToChannel(
    { kind: "discord", webhookUrl: "https://discord/hook" },
    long,
  );
  const [embed] = (
    capture.calls[0].body as {
      embeds: { title: string; description: string }[];
    }
  ).embeds;
  assert.equal(embed.title.length, 256);
  assert.equal(embed.description.length, 4096);
});

test("a text longer than Telegram takes is cut, its link kept, no emoji halved", async () => {
  capture = captureFetch();
  const channel = { kind: "telegram", botToken: "x", chatId: "1" } as const;
  await sendToChannel(channel, long);
  await sendToChannel(channel, { ...long, body: "🚀".repeat(3_000) });
  await sendToChannel(channel, { ...long, body: "a" + "🚀".repeat(3_000) });
  for (const call of capture.calls) {
    const { text } = call.body as { text: string };
    assert.ok(text.length <= 4096 && text.length >= 4094, `${text.length}`);
    assert.ok(text.endsWith(`…\n${long.url}`));
    assert.ok(text.isWellFormed());
  }
});
