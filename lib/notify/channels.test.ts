import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_BRAND,
  __resetBrandForTest,
  setCurrentBrand,
} from "../branding/current";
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

test("Teams gets one adaptive card, plain text and in size, with a button only when there is a link", async () => {
  capture = captureFetch();
  const channel = {
    kind: "msteams",
    webhookUrl: "https://msteams/hook",
  } as const;
  await sendToChannel(channel, { ...long, body: "界".repeat(9_000) });
  await sendToChannel(channel, {
    ...long,
    title: "my_app *failed*",
    body: "[x](y)",
    url: null,
  });
  const cards = capture.calls.map((call) => {
    const body = call.body as {
      type: string;
      attachments: {
        contentType: string;
        content: {
          body: { type: string; inlines: { text: string }[] }[];
          actions?: { url: string }[];
        };
      }[];
    };
    assert.equal(body.type, "message");
    assert.equal(body.attachments.length, 1);
    assert.ok(Buffer.byteLength(JSON.stringify(body)) < 28_000);
    return body.attachments[0].content;
  });
  assert.equal(cards[0].actions?.[0].url, long.url);
  assert.ok(cards[0].body[1].inlines[0].text.endsWith("…"));
  assert.equal("actions" in cards[1], false);
  assert.deepEqual(
    cards[1].body.map((b) => [b.type, b.inlines[0].text]),
    [
      ["RichTextBlock", "my_app *failed*"],
      ["RichTextBlock", "[x](y)"],
    ],
  );
});

test("a brand name with an apostrophe reads as it is in a Discord alert", async () => {
  capture = captureFetch();
  setCurrentBrand({ ...DEFAULT_BRAND, name: "Rockin' {Cloud}" });
  try {
    await sendToChannel(
      { kind: "discord", webhookUrl: "https://discord/hook" },
      { ...long, key: "deplo_update_available" },
    );
  } finally {
    __resetBrandForTest();
  }
  const [embed] = (
    capture.calls[0].body as {
      embeds: { author: { name: string }; fields: { value: string }[] }[];
    }
  ).embeds;
  assert.equal(embed.fields[0].value, "Rockin' {Cloud} update available");
  assert.match(embed.author.name, /This Rockin' \{Cloud\} instance/);
});
