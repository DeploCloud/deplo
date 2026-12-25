import assert from "node:assert/strict";
import { test } from "node:test";
import { all, readKv } from "../src/shared/store";
import type { EmailTexts, Result } from "../src/shared/types";
import type { EmailSettings } from "../src/staff/email";
import { type HostingHost, hosting } from "./host";

const IT = {
  subject: "Benvenuto {name}",
  text: "Ciao {name}, {service}: {link}",
};
const save = (host: HostingHost, texts: Partial<EmailTexts>) =>
  host.call<Result<null>>("email.save", { texts });
const read = async (host: HostingHost) => {
  const r = await host.call<Result<EmailSettings>>("email.read");
  assert.ok(r.ok);
  return r.value;
};
const refused = async (answer: Promise<Result<unknown>>) => {
  const r = await answer;
  assert.ok(!r.ok, "it was not refused");
  return [r.error.code, r.error.field];
};

test("an email text without {link} is refused", async () => {
  const host = hosting();
  assert.deepEqual(
    await refused(save(host, { en: { subject: "Hello", text: "Come in" } })),
    ["link_missing", "text"],
  );
  assert.deepEqual((await read(host)).texts, {});
});

test("a language given is saved, one left empty goes back to the default, the others stay", async () => {
  const host = hosting();
  const EN = { subject: "Hello", text: "Come in: {link}" };
  await save(host, { it: IT, en: EN });
  assert.deepEqual((await read(host)).texts, { it: IT, en: EN });
  await save(host, { it: { subject: " ", text: "" } });
  assert.deepEqual((await read(host)).texts, { en: EN });
});

test("half a text, a subject of two lines and an unknown language are refused", async () => {
  const host = hosting();
  const cases: [unknown, string][] = [
    [{ en: { subject: "", text: "{link}" } }, "subject"],
    [{ en: { subject: "Hello", text: "" } }, "text"],
    [{ en: { subject: "a\nb", text: "{link}" } }, "subject"],
    [{ en: { subject: "a".repeat(201), text: "{link}" } }, "subject"],
    [{ en: { subject: "Open {link}", text: "{link}" } }, "subject"],
    [{ en: { subject: "a", text: `{link}${"a".repeat(10_001)}` } }, "text"],
    [{ en: { subject: 1, text: "{link}" } }, "subject"],
  ];
  for (const [texts, field] of cases) {
    const answer = await refused(save(host, texts as Partial<EmailTexts>));
    assert.deepEqual(answer, ["invalid_value", field], JSON.stringify(texts));
  }
  assert.equal(
    (await refused(save(host, { xx: IT } as Partial<EmailTexts>)))[0],
    "invalid_request",
  );
  assert.deepEqual((await read(host)).texts, {});
});

test("a test that leaves is remembered; one that does not is not", async () => {
  const host = hosting();
  host.deplo.addUser({ email: "staff@example.com", staff: true });
  await save(host, { it: IT });
  const send = (to: string) =>
    host.call<Result<null>>(
      "email.test",
      { to, locale: "it" },
      { name: "Anna" },
    );
  assert.deepEqual(await refused(send("nobody@example.com")), [
    "user_not_found",
    "to",
  ]);
  assert.deepEqual(await refused(send("not an address")), [
    "invalid_value",
    "to",
  ]);
  assert.equal((await read(host)).testedAt, null);

  assert.ok((await send(" staff@example.com ")).ok);
  assert.ok((await read(host)).testedAt);
  const [mail] = host.deplo.emails;
  assert.equal(mail.to, "staff@example.com");
  assert.equal(mail.subject, "Benvenuto Anna");
  assert.ok(!/\{(link|name|service)\}/.test(mail.text), mail.text);
  assert.ok(mail.text.includes("https://panel.example.com"));
});

test("a mail server that is off is said, and nothing is remembered", async () => {
  const host = hosting();
  host.loseAnswer("email.send");
  host.deplo.addUser({ email: "staff@example.com" });
  await save(host, { en: IT });
  assert.equal(
    (
      await refused(
        host.call("email.test", { to: "staff@example.com", locale: "en" }),
      )
    )[0],
    "email_not_sent",
  );
  assert.equal(await host.inside(() => readKv("email.tested_at")), null);
});

test("a name with a dollar sign arrives as it is", async () => {
  const host = hosting();
  host.deplo.addUser({ email: "a@example.com" });
  await save(host, { en: { subject: "{name}", text: "{link}" } });
  await host.call(
    "email.test",
    { to: "a@example.com", locale: "en" },
    { name: "A$&B" },
  );
  assert.equal(host.deplo.emails[0].subject, "A$&B");
});

test("the staff log says which languages changed, never the words", async () => {
  const host = hosting();
  await save(host, { it: IT });
  const [log] = await host.inside(() => all("staff_actions"));
  assert.equal(log.action, "email.save");
  assert.equal(log.detail, "it");
  assert.ok(!JSON.stringify(log).includes("Benvenuto"));
});
