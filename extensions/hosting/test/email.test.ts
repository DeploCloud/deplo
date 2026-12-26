import assert from "node:assert/strict";
import { test } from "node:test";
import { all, readKv } from "../src/shared/store";
import type { EmailTexts, Result } from "../src/shared/types";
import type { EmailSettings } from "../src/staff/email";
import { type HostingHost, hosting } from "./host";
import { openPage } from "./page";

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
  const send = (to: string) =>
    host.call<Result<null>>(
      "email.test",
      { to, locale: "it", mail: IT },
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
  const mail = { to: "staff@example.com", locale: "en", mail: IT };
  assert.equal(
    (await refused(host.call("email.test", mail)))[0],
    "email_not_sent",
  );
  assert.equal(await host.inside(() => readKv("email.tested_at")), null);
});

test("a name with a dollar sign arrives as it is", async () => {
  const host = hosting();
  host.deplo.addUser({ email: "a@example.com" });
  await host.call(
    "email.test",
    {
      to: "a@example.com",
      locale: "en",
      mail: { subject: "{name}", text: "{link}" },
    },
    { name: "A$&B" },
  );
  assert.equal(host.deplo.emails[0].subject, "A$&B");
});

test("a test sends the text it is given and saves nothing, and a wrong text does not leave", async () => {
  const host = hosting();
  host.deplo.addUser({ email: "a@example.com" });
  await save(host, { en: IT });
  const send = (mail: object) =>
    host.call<Result<null>>("email.test", {
      to: "a@example.com",
      locale: "en",
      mail,
    });
  assert.deepEqual(await refused(send({ subject: "New", text: "Come in" })), [
    "link_missing",
    "text",
  ]);
  assert.deepEqual(await refused(send({ subject: "", text: "" })), [
    "invalid_value",
    "subject",
  ]);
  assert.equal(host.deplo.emails.length, 0);
  assert.ok((await send({ subject: "New", text: "Come in: {link}" })).ok);
  assert.equal(host.deplo.emails[0].subject, "New");
  assert.deepEqual((await read(host)).texts, { en: IT });
});

test("the page tests what is written there, and leaves the customers' text alone", async (t) => {
  const host = hosting();
  host.deplo.addUser({ email: "a@example.com" });
  await save(host, { en: IT });
  const page = await openPage(t, host, "email");
  await page.set("subject", "Half a");
  await page.set("to", "a@example.com");
  await page.press("Send the test");
  assert.equal(host.deplo.emails[0].subject, "Half a");
  assert.deepEqual((await read(host)).texts, { en: IT });
  assert.equal(page.control("subject").value, "Half a");
  await page.press("Save");
  assert.equal((await read(host)).texts.en?.subject, "Half a");
});

test("going back to the standard text asks first, and shows it", async (t) => {
  const host = hosting();
  await save(host, { en: IT });
  const { defaults } = await read(host);
  const page = await openPage(t, host, "email");
  await page.press("Use the standard text");
  assert.deepEqual((await read(host)).texts, { en: IT });
  await page.press("Cancel");
  assert.equal(page.control("subject").value, IT.subject);
  await page.press("Use the standard text");
  await page.press("Use the standard text");
  assert.deepEqual((await read(host)).texts, {});
  assert.ok(page.text().includes(defaults.en.subject));
  // Nothing of theirs is lost: no question.
  await page.press("Write your own");
  await page.press("Use the standard text");
  assert.ok(page.button("Write your own"));
});

test("a text that ends with an empty line has nothing left to save once saved", async (t) => {
  const host = hosting();
  await save(host, { en: IT });
  const page = await openPage(t, host, "email");
  await page.set("text", `${IT.text}\nBye\n`);
  assert.ok(page.buttons().includes("Save"));
  await page.press("Save");
  assert.ok(!page.buttons().includes("Save"));
});

test("without an email service nothing can be tested", async (t) => {
  const host = hosting();
  host.deplo.settings.emailSet = false;
  const page = await openPage(t, host, "email");
  assert.equal(page.button("Send the test").disabled, true);
  assert.equal(page.control("to").disabled, true);
});

test("the staff log says which languages changed, never the words", async () => {
  const host = hosting();
  await save(host, { it: IT });
  const [log] = await host.inside(() => all("staff_actions"));
  assert.equal(log.action, "email.save");
  assert.equal(log.detail, "it");
  assert.ok(!JSON.stringify(log).includes("Benvenuto"));
});
