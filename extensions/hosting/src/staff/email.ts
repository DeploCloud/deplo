import { defaultTexts } from "../activation";
import { attempt, call } from "../shared/host";
import { logStaff } from "../shared/log";
import { readKv, writeKv } from "../shared/store";
import {
  type EmailTexts,
  type Fn,
  type Locale,
  LOCALES,
  ok,
  refuse,
  type Result,
} from "../shared/types";

type Mail = EmailTexts[Locale];
export interface EmailSettings {
  /** The provider's own; a language without one uses the default. */
  texts: Partial<EmailTexts>;
  defaults: EmailTexts;
  testedAt: string | null;
  /** The panel can send email at all. */
  emailSet: boolean;
}

const wrong = (field: string, message: string) =>
  refuse("invalid_value", "provider", message, { field });
const isLocale = (l: unknown): l is Locale => LOCALES.includes(l as Locale);

const read: Fn<Record<string, never>, EmailSettings> = async () => {
  const { emailSet } = await call("hosting.settings.write", { op: "read" });
  return ok({
    texts: (await readKv("email.texts")) ?? {},
    defaults: defaultTexts(),
    testedAt: await readKv("email.tested_at"),
    emailSet,
  });
};

/** A text customers can get, or what is wrong with it. */
function checked(mail: Partial<Mail> | undefined): Result<Mail> {
  if (typeof mail?.subject !== "string")
    return wrong("subject", "The subject is not text.");
  if (typeof mail.text !== "string")
    return wrong("text", "The text is not text.");
  const subject = mail.subject.trim();
  const text = mail.text.trim();
  if (!subject || subject.length > 200 || /[\r\n]|\{link\}/.test(subject))
    return wrong(
      "subject",
      "The subject is one line of at most 200 characters, without the link.",
    );
  if (!text || text.length > 10_000)
    return wrong("text", "The text needs 1 to 10000 characters.");
  if (!text.includes("{link}"))
    return refuse("link_missing", "provider", "The text must hold {link}.", {
      field: "text",
    });
  return ok({ subject, text });
}

/** A language given with both fields empty goes back to the default; one not given stays as it is. */
const save: Fn<{ texts: Partial<EmailTexts> }, null> = async (
  { texts },
  who,
) => {
  const given = Object.entries(texts ?? {});
  const kept = (await readKv("email.texts")) ?? {};
  for (const [locale, mail] of given) {
    if (!isLocale(locale))
      return refuse(
        "invalid_request",
        "provider",
        `There is no language "${locale}".`,
      );
    if (mail?.subject?.trim?.() === "" && mail.text?.trim?.() === "") {
      delete kept[locale];
      continue;
    }
    const good = checked(mail);
    if (!good.ok) return good;
    kept[locale] = good.value;
  }
  if (!given.length) return ok(null);
  await writeKv("email.texts", kept);
  await logStaff(who, "email.save", null, given.map(([l]) => l).join(", "));
  return ok(null);
};

/** Sends the text it is given and saves nothing, with sample values in the place of a customer's. */
const test: Fn<{ to: string; locale: Locale; mail: Mail }, null> = async (
  { to, locale, mail },
  who,
) => {
  const address = String(to ?? "").trim();
  if (address.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(address))
    return wrong("to", "This is not an email address.");
  if (!isLocale(locale)) return wrong("locale", "There is no such language.");
  const good = checked(mail);
  if (!good.ok) return good;
  const { panelUrl } = await call("hosting.settings.write", { op: "read" });
  const sample: Record<string, string> = {
    name: who?.name ?? "",
    service: "n8n",
    link: panelUrl,
  };
  const fill = (text: string) =>
    text.replace(/\{(name|service|link)\}/g, (_, name: string) => sample[name]);
  const { code } = await attempt("email.send", {
    to: address,
    subject: fill(good.value.subject).slice(0, 200),
    text: fill(good.value.text),
  });
  if (code === "BAD_INPUT")
    return refuse(
      "user_not_found",
      "provider",
      "A test goes only to somebody who has an account here.",
      { field: "to" },
    );
  if (code)
    return refuse("email_not_sent", "provider", "The email did not leave.");
  await writeKv("email.tested_at", new Date().toISOString());
  await logStaff(who, "email.test", null, locale);
  return ok(null);
};

export const functions = {
  "email.read": read,
  "email.save": save,
  "email.test": test,
};
