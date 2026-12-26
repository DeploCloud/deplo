import { MAX_DOWNLOAD_BYTES } from "@deplocloud/sdk/ui";
import {
  badge,
  button,
  confirm,
  copyField,
  type Ctx,
  empty,
  field,
  h,
  head,
  initials,
  notice,
  part,
  split,
  when,
} from "../shared/kit";
import { cardBones } from "../shared/bones";
import { owner } from "../shared/art";
import type { CustomerCard, ExportPart } from "../staff/customers";
import type { ServiceShown } from "../staff/services";
import {
  addressOf,
  facts,
  listing,
  lookOf,
  opener,
  operations,
  orderOf,
  show,
  standing,
  stateBadge,
  tileOf,
} from "./services";

/** The pieces of an export as JSON files, each whole and small enough for a page to hand over. */
export function filesOf(
  parts: ExportPart[],
  max = MAX_DOWNLOAD_BYTES,
): string[] {
  const json = (v: unknown) => JSON.stringify(v, null, 2);
  const bytes = (v: unknown) => new TextEncoder().encode(json(v)).length;
  const files: { part: ExportPart; size: number }[] = [];
  for (const part of parts) {
    const size = bytes(part);
    const last = files.at(-1);
    // Joined, two pieces take less than the sum of the two.
    if (last && last.size + size <= max) {
      last.part.activity.push(...part.activity);
      last.size += size;
    } else
      files.push({ part: { ...part, activity: [...part.activity] }, size });
  }
  return files.map((f) => json(f.part));
}

const account = ({ t }: Ctx, waiting: boolean, none: boolean) =>
  none
    ? badge(t("ui.customers.account.none"), "warn")
    : waiting
      ? badge(t("ui.customers.account.waiting"))
      : badge(t("ui.customers.account.active"), "good");

export function render(ctx: Ctx) {
  const { ui, root, t } = ctx;
  // Counts the times the person went to another view: an answer asked from one before draws nothing.
  let turn = 0;

  const list = listing(ctx, {
    read: (search, page) => ctx.call("customers.list", { search, page }),
    searchLabel: t("ui.customers.search"),
    caption: t("ui.customers.title"),
    columns: ["name", "number", "account", "since"].map((c) =>
      t(`ui.customers.col.${c}`),
    ),
    row: (c) => [
      h(
        "div",
        { className: "who" },
        initials(c.name),
        h(
          "div",
          null,
          opener(c.name, () => {
            turn++;
            return open(c.id);
          }),
          h("div", { className: "muted small" }, c.email),
        ),
      ),
      h(
        "div",
        null,
        c.billing_id,
        h("div", { className: "muted small" }, c.billing),
      ),
      account(ctx, !c.activated, !c.user_id),
      when(ctx, c.created_at),
    ],
    art: "customers",
    empty: t("ui.customers.empty"),
    soon: t("ui.customers.soon"),
  });

  const back = () => {
    turn++;
    return list();
  };

  async function open(id: string, said?: Node): Promise<void> {
    const mine = turn;
    const got = await ctx.call("customers.read", { id });
    if (mine !== turn) return;
    if (got) return draw(got.value, said);
    // Reading the list at once would take the reason off the page.
    if (root.querySelector(".skeleton"))
      root.replaceChildren(
        h("div", { className: "row" }, button(t("ui.common.back"), back)),
      );
    // A link is said once: it stays even when the card cannot be read.
    if (said) root.prepend(h("div", { role: "status" }, said));
  }

  function draw(card: CustomerCard, said?: Node) {
    const { customer: c, user, may } = card;
    const waiting = !!user && !user.activated;
    ctx.actions.replaceChildren();
    show(
      root,
      head(ctx, c.name, {
        back,
        beside: [account(ctx, waiting, !user)],
        sub: c.email,
      }),
      split(
        [
          said && h("div", { role: "status" }, said),
          waiting && !said && invited(card),
          !user && may.manage && linkForm(card),
          card.services.length
            ? part(
                t("ui.services.title"),
                h(
                  "div",
                  { className: "lines" },
                  ...card.services.map((s) => serviceLine(card, s)),
                ),
              )
            : empty("nobody", t("ui.customers.no_services")),
        ],
        [
          owner(card.services.map(lookOf)),
          facts([
            [
              t("ui.customers.signs_in"),
              user && user.email.toLowerCase() !== c.email.toLowerCase()
                ? user.email
                : null,
            ],
            [t("ui.customers.col.number"), c.billing_id],
            [t("ui.customers.col.billing"), card.billing.name],
            [t("ui.customers.language"), c.locale && language(c.locale)],
            [t("ui.customers.col.since"), when(ctx, c.created_at)],
          ]),
          may.manage && exporter(card),
        ],
      ),
    );
  }

  const language = (locale: string) =>
    new Intl.DisplayNames(ui.lang, { type: "language" }).of(locale) ?? locale;

  /** Who has not chosen a password yet, and the link that lets them. */
  function invited(card: CustomerCard) {
    const { customer: c, user, may, billing } = card;
    const until = c.activation_expires_at;
    return notice(
      h(
        "div",
        { className: "row between" },
        h(
          "p",
          null,
          until
            ? t(
                Date.parse(until) > Date.now()
                  ? "ui.customers.link_until"
                  : "ui.customers.link_expired",
                { date: when(ctx, until) },
              )
            : t("ui.customers.account.waiting"),
        ),
        may.manage &&
          !user!.staff &&
          button(
            t(
              billing.sends_link
                ? "ui.customers.create_link"
                : "ui.customers.send",
            ),
            () => send(card),
          ),
      ),
      "warn",
    );
  }

  async function send({ customer, user }: CustomerCard) {
    const mine = turn;
    const sent = await ctx.call("customers.send_link", { id: customer.id });
    if (!sent) return;
    const { url, expires_at } = sent.value;
    const date = when(ctx, expires_at);
    // Shown once, even to who went back: the link is nowhere else, not even in the log.
    if (mine !== turn && !url) return;
    await open(
      customer.id,
      url
        ? notice(
            h(
              "div",
              { className: "stack" },
              h("p", null, t("ui.customers.hand_over", { date })),
              copyField(ctx, t("ui.customers.activation_link"), url),
            ),
            "warn",
          )
        : notice(
            t("ui.customers.sent", {
              email: user?.email ?? customer.email,
              date,
            }),
            "good",
          ),
    );
  }

  function linkForm({ customer: c, services }: CustomerCard) {
    // The API keeps who ordered with an email somebody has, for staff to link: no account was ever tried.
    const refused = !c.user_id && !c.user_intent_at && !services.length;
    const email = h("input", {
      type: "email",
      maxLength: 320,
      autocomplete: "off",
      value: c.email,
    });
    const link = button(t("ui.customers.link.action"), async () => {
      const address = email.value.trim();
      const yes =
        !address ||
        (await confirm(ctx, {
          title: t("ui.customers.link.confirm", {
            email: address,
            customer: c.name,
          }),
          text: t("ui.customers.link.text", { customer: c.name }),
          action: t("ui.customers.link.action"),
        }));
      if (!yes) return;
      const mine = turn;
      const done = await ctx.call("customers.link_user", {
        id: c.id,
        email: address,
      });
      if (done && mine === turn)
        await open(c.id, notice(t("ui.customers.link.done"), "good"));
    });
    email.onkeydown = (e) => {
      if (e.key !== "Enter") return;
      // Or the same key presses the first button of the question that opens.
      e.preventDefault();
      link.click();
    };
    return part(
      t("ui.customers.link.title"),
      refused
        ? notice(t("ui.customers.link.refused", { email: c.email }), "warn")
        : h("p", { className: "muted" }, t("ui.customers.link.intro")),
      h(
        "div",
        { className: "beside" },
        field(t("ui.customers.link.email"), email, { name: "email" }),
        link,
      ),
    );
  }

  const serviceLine = (card: CustomerCard, s: ServiceShown) =>
    h(
      "div",
      { className: "line" },
      tileOf(s),
      h(
        "div",
        { className: "grow stack tight" },
        card.may.services
          ? opener(s.product_name, () =>
              ui.open(
                `/extensions/hosting/services?service=${encodeURIComponent(s.id)}`,
              ),
            )
          : h("strong", null, s.product_name),
        h(
          "p",
          { className: "muted small" },
          [orderOf(ctx, s), s.domain ?? addressOf(s)]
            .filter(Boolean)
            .join(" · "),
        ),
        standing(ctx, s),
      ),
      stateBadge(ctx, s),
      card.may.manage &&
        h(
          "div",
          { className: "row" },
          ...operations(
            ctx,
            s,
            { customer: card.customer.name, graceDays: card.graceDays },
            async (op) => {
              const mine = turn;
              const done = await ctx.call("customers.lifecycle", {
                serviceId: s.id,
                op,
              });
              if (done && mine === turn) await open(card.customer.id);
            },
            "ghost",
          ),
        ),
    );

  function exporter({ customer: c }: CustomerCard) {
    const said = h("p", { role: "status", className: "muted" });
    const actions = h("div", { className: "row" });
    const start = button(t("ui.customers.export.action"), async () => {
      const parts: ExportPart[] = [];
      let read = 0;
      let cursor: string | null = null;
      do {
        said.textContent = t("ui.customers.export.reading", { count: read });
        const got: {
          value: { part: ExportPart; cursor: string | null };
        } | null = await ctx.call("customers.export", {
          id: c.id,
          ...(cursor ? { cursor } : {}),
        });
        if (!got || !actions.isConnected) {
          said.textContent = "";
          return;
        }
        parts.push(got.value.part);
        read += got.value.part.activity.length;
        cursor = got.value.cursor;
      } while (cursor);
      const files = filesOf(parts);
      said.textContent = t("ui.customers.export.ready");
      const base = `customer-${c.billing_id.replace(/[^\w-]+/g, "-").slice(0, 100)}`;
      // A file is handed over only right after a click, and reading may outlast the first one.
      actions.replaceChildren(
        ...files.map((text, i) =>
          button(
            files.length === 1
              ? t("ui.customers.export.save")
              : t("ui.customers.export.save_part", {
                  part: i + 1,
                  total: files.length,
                }),
            () =>
              ui.download({
                name:
                  files.length === 1 ? `${base}.json` : `${base}-${i + 1}.json`,
                type: "application/json",
                text,
              }),
            "primary",
          ),
        ),
      );
    });
    actions.append(start);
    return part(
      t("ui.customers.export.title"),
      h("p", { className: "muted" }, t("ui.customers.export.intro")),
      said,
      actions,
    );
  }

  if (!ui.query.customer) return list();
  root.append(cardBones(ctx));
  return open(ui.query.customer);
}
