import { icon } from "../shared/iso";
import {
  button,
  confirm,
  type Ctx,
  field,
  h,
  notice,
  saveBar,
  select,
  skeleton,
  toast,
  when,
} from "../shared/kit";
import { type Locale, LOCALES } from "../shared/types";
import type { EmailSettings } from "../staff/email";
import { onEnter } from "./integrations";

/** The email as it arrives, with what is written for each customer marked. */
const letter = (lang: string, mail: { subject: string; text: string }) => {
  const marked = (text: string) =>
    text
      .split(/(\{(?:link|name|service)\})/)
      .map((part, i) => (i % 2 ? h("mark", null, part.slice(1, -1)) : part));
  return h(
    "blockquote",
    { className: "letter", lang },
    h(
      "div",
      { className: "who" },
      h("span", { className: "initials" }, icon("mail", 14)),
      h("strong", null, ...marked(mail.subject)),
    ),
    h("p", null, ...marked(mail.text)),
  );
};

/** Where the panel keeps its own email settings. */
export const MAIL_SETTINGS =
  "/settings/platform?tab=general#instance-email-row";

export async function render(ctx: Ctx) {
  const { ui, root, t, call } = ctx;
  root.append(skeleton(ctx, 4));
  const got = await call("email.read", {});
  if (!got) {
    root.replaceChildren(
      button(t("ui.common.retry"), () => {
        root.replaceChildren();
        return render(ctx);
      }),
    );
    return;
  }
  const now: EmailSettings = got.value;
  const names = new Intl.DisplayNames(ui.lang, { type: "language" });
  let locale: Locale = LOCALES.find((l) => l === ui.lang) ?? "en";

  const text = h("section", { className: "card" });
  const preview = h("div");
  const show = () =>
    preview.replaceChildren(letter(locale, written() ?? now.defaults[locale]));
  text.oninput = () => show();
  let draft: { subject: HTMLInputElement; text: HTMLTextAreaElement } | null =
    null;
  const written = () =>
    draft && { subject: draft.subject.value, text: draft.text.value };
  const changed = (from = now.texts[locale]) => {
    const mine = written();
    return (
      !!mine && (mine.subject !== from?.subject || mine.text !== from.text)
    );
  };

  async function save(): Promise<boolean> {
    const mine = written();
    if (!mine) return true;
    // Another language may be on the page when the answer comes.
    const saved = locale;
    if (!(await call("email.save", { texts: { [saved]: mine } }))) return false;
    now.texts[saved] = {
      subject: mine.subject.trim(),
      text: mine.text.trim(),
    };
    return true;
  }

  const bar = saveBar(
    ctx,
    text,
    async () => {
      const saved = await save();
      if (saved) toast(t("ui.common.saved"));
      return saved;
    },
    () => write(),
    () => changed(),
  );

  function write(from = now.texts[locale]) {
    draft = null;
    bar.hidden = true;
    const languages = select(
      LOCALES.map((l) => ({ value: l, label: names.of(l) ?? l })),
      locale,
      async (next) => {
        if (changed()) {
          const leave = await confirm(ctx, {
            title: t("ui.email.leave"),
            text: t("ui.email.leave_text"),
            action: t("ui.email.leave_action"),
          });
          if (!leave) return void (languages.value = locale);
        }
        locale = next;
        write();
        document.getElementById("language")?.focus();
      },
    );
    languages.id = "language";
    const language = field(t("ui.email.language"), languages);
    if (!from) {
      const standard = now.defaults[locale];
      text.replaceChildren(
        language,
        h(
          "div",
          { className: "row between" },
          h("p", { className: "muted" }, t("ui.email.default")),
          button(t("ui.email.own"), () => write(standard), "", "pencil"),
        ),
      );
      return show();
    }
    draft = {
      subject: h("input", { value: from.subject, maxLength: 200 }),
      text: h("textarea", { value: from.text, rows: 10, maxLength: 10_000 }),
    };
    text.replaceChildren(
      language,
      field(t("ui.email.subject"), draft.subject, { name: "subject" }),
      field(t("ui.email.text"), draft.text, {
        name: "text",
        hint: t("ui.email.text_hint"),
      }),
      h(
        "div",
        { className: "row" },
        button(
          t("ui.email.reset"),
          async () => {
            const lost = changed(now.defaults[locale]) || !!now.texts[locale];
            const sure =
              !lost ||
              (await confirm(ctx, {
                title: t("ui.email.reset_title"),
                text: t("ui.email.reset_text"),
                action: t("ui.email.reset"),
              }));
            if (!sure) return;
            const saved = locale;
            if (now.texts[saved]) {
              const none = { [saved]: { subject: "", text: "" } };
              if (!(await call("email.save", { texts: none }))) return;
              delete now.texts[saved];
            }
            if (saved === locale) write();
          },
          "ghost",
        ),
      ),
    );
    show();
  }

  const last = h("p", { className: "muted small", role: "status" });
  const tested = () =>
    (last.textContent = now.testedAt
      ? t("ui.email.tested", { when: when(ctx, now.testedAt) })
      : "");
  const to = h("input", { type: "email", autocomplete: "email" });
  const send = button(t("ui.email.send"), async () => {
    tested();
    const mail = written() ?? now.defaults[locale];
    if (!(await call("email.test", { to: to.value, locale, mail }))) return;
    now.testedAt = new Date().toISOString();
    last.textContent = t("ui.email.sent");
  });
  to.disabled = send.disabled = !now.emailSet;
  const trial = h(
    "section",
    { className: "card" },
    h("h2", null, t("ui.email.test")),
    h(
      "div",
      { className: "beside" },
      field(t("ui.email.to"), to, { name: "to", hint: t("ui.email.to_hint") }),
      send,
    ),
    last,
  );
  onEnter(trial, send);

  write();
  tested();
  root.replaceChildren(
    ...(now.emailSet
      ? []
      : [
          notice(
            h(
              "div",
              { className: "row between" },
              h("p", null, t("ui.email.not_set")),
              button(t("ui.email.open_settings"), () => ui.open(MAIL_SETTINGS)),
            ),
            "warn",
          ),
        ]),
    h(
      "div",
      { className: "halves" },
      h("div", { className: "stack wide" }, text, trial),
      preview,
    ),
    bar,
  );
}
