import {
  badge,
  button,
  confirm,
  copyField,
  type Ctx,
  empty,
  field,
  h,
  notice,
  pager,
  select,
  skeleton,
  table,
  when,
} from "../shared/kit";
import type { BillingRequestRow, IntegrationRow } from "../shared/types";
import type { IntegrationView, SaveIntegration } from "../staff/integrations";

/** The sandboxed frame may not submit a form: Enter in a field presses its button. */
export function onEnter(box: HTMLElement, press: HTMLButtonElement) {
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    press.click();
  });
}

/** The text of a key, or `otherwise` when the locales do not have it: another version wrote it. */
export function sayOr(t: Ctx["t"], key: string, otherwise: string): string {
  const text = t(key);
  return text === key ? otherwise : text;
}

type Kind = IntegrationRow["type"];
/** Shown once, right after they are born. */
interface Fresh {
  key?: string;
  secret?: string;
}

// The names WHMCS and our module show on their own pages: the same in every language.
const WHMCS = {
  name: "WHMCS",
  folder: "modules/servers/deplo",
  module: "Deplo Hosting",
  menu: "System Settings > Servers",
  field: "Deplo product",
};
const MODULE = `/${WHMCS.folder}/callback.php`;

/** The address for notices: of WHMCS staff only know where they open it. */
export function callbackOf(type: Kind, typed: string): string {
  const text = typed.trim();
  if (type !== "whmcs" || !text) return text;
  const site = /^[a-z]+:\/\//i.test(text) ? text : `https://${text}`;
  return site.endsWith(MODULE) ? site : site.replace(/\/+$/, "") + MODULE;
}
export const siteOf = (type: Kind, callback: string | null) =>
  type === "whmcs" && callback?.endsWith(MODULE)
    ? callback.slice(0, -MODULE.length)
    : (callback ?? "");

export async function render(ctx: Ctx) {
  const { ui, root, t, call } = ctx;
  // Counts the views asked for: one that comes late never covers the next.
  let turn = 0;
  const heading = (text: string) => h("h2", { tabIndex: -1 }, text);
  const show = (title: HTMLElement | null, ...parts: (Node | string)[]) => {
    root.replaceChildren(...parts);
    title?.focus();
  };
  const back = () =>
    h(
      "div",
      { className: "row" },
      button(t("ui.common.back"), () => list()),
    );
  const status = (i: IntegrationView) =>
    i.disabled_at
      ? badge(t("ui.integrations.status.off"))
      : i.last_seen_at
        ? badge(t("ui.integrations.status.on"), "good")
        : badge(t("ui.integrations.status.waiting"), "warn");

  async function list() {
    const mine = ++turn;
    show(null, skeleton(ctx));
    const got = await call("integrations.list", {});
    if (mine !== turn) return;
    if (!got) return show(null, button(t("ui.common.retry"), list));
    const { integrations } = got.value;
    const add = () =>
      button(t("ui.integrations.add"), () => create(), "primary");
    if (!integrations.length)
      return show(null, empty(t("ui.integrations.none"), add()));
    const on = integrations.filter((i) => !i.disabled_at);
    show(
      null,
      h("div", { className: "row" }, add()),
      ...[...on, ...integrations.filter((i) => i.disabled_at)].map((i) =>
        h(
          "section",
          { className: "card" },
          h(
            "div",
            { className: "row between" },
            h("div", { className: "row" }, h("h2", null, i.name), status(i)),
            button(t("ui.integrations.open"), () => detail(i.id)),
          ),
          h(
            "p",
            { className: "muted" },
            [t(`ui.integrations.type.${i.type}`), !i.disabled_at && called(i)]
              .filter(Boolean)
              .join(" · "),
          ),
        ),
      ),
    );
  }
  const called = (i: IntegrationView) =>
    i.last_seen_at
      ? t("ui.integrations.called", { when: when(ctx, i.last_seen_at) })
      : t("ui.integrations.not_called");

  function privateBox(checked: boolean) {
    const input = h("input", { type: "checkbox", checked });
    input.setAttribute("aria-describedby", "private-hint");
    const node = h(
      "div",
      { className: "field", "data-field": "allowPrivate" },
      h("label", null, input, " ", t("ui.integrations.private")),
      h(
        "p",
        { id: "private-hint", className: "muted" },
        t("ui.integrations.private_hint"),
      ),
    );
    return { input, node };
  }

  /** The fields of an integration, and what they say now. */
  function fields(i: IntegrationView | null) {
    let type: Kind = i?.type ?? "whmcs";
    const name = h("input", {
      value: i?.name ?? WHMCS.name,
      maxLength: 100,
    });
    const site = h("input", {
      value: siteOf(type, i?.callback_url ?? null),
      inputMode: "url",
      autocomplete: "off",
      spellcheck: false,
    });
    const address = h("div");
    const label = () =>
      address.replaceChildren(
        type === "whmcs"
          ? field(t("ui.integrations.site"), site, {
              name: "callbackUrl",
              hint: t("ui.integrations.site_hint"),
            })
          : field(t("ui.integrations.callback"), site, {
              name: "callbackUrl",
              hint: t("ui.integrations.callback_hint"),
            }),
      );
    label();
    const kind = select(
      (["whmcs", "custom"] as const).map((value) => ({
        value,
        label: t(`ui.integrations.type.${value}`),
      })),
      type,
      (next) => {
        // The name we proposed follows the kind until somebody writes one.
        const proposed = (k: Kind) =>
          k === "whmcs" ? WHMCS.name : t("ui.integrations.custom_name");
        if (name.value === proposed(type)) name.value = proposed(next);
        site.value = siteOf(next, callbackOf(type, site.value) || null);
        type = next;
        label();
      },
    );
    const ips = h("textarea", {
      value: (JSON.parse(i?.allowed_ips_json ?? "[]") as string[]).join("\n"),
      rows: 3,
      className: "mono",
      spellcheck: false,
    });
    const inside = privateBox(i?.private ?? false);
    const perMinute = h("input", {
      type: "number",
      className: "short",
      min: "1",
      max: "1200",
      value: String(i?.per_minute ?? 120),
    });
    const sender = select(
      (["deplo", "billing"] as const).map((value) => ({
        value,
        label: t(`ui.integrations.sender.${value}`),
      })),
      i?.activation_by ?? "deplo",
    );
    const more = h(
      "details",
      null,
      h("summary", null, t("ui.integrations.more")),
      h(
        "div",
        { className: "stack" },
        field(t("ui.integrations.sender"), sender, {
          name: "activationBy",
          hint: t("ui.integrations.sender_hint"),
        }),
        field(t("ui.integrations.ips"), ips, {
          name: "allowedIps",
          hint: t("ui.integrations.ips_hint"),
        }),
        field(t("ui.integrations.per_minute"), perMinute, {
          name: "perMinute",
          hint: t("ui.integrations.per_minute_hint"),
        }),
      ),
    );
    return {
      nodes: [
        field(t("ui.integrations.type"), kind, { name: "type" }),
        field(t("ui.integrations.name"), name, { name: "name" }),
        h("div", { className: "stack" }, address, inside.node),
        more,
      ],
      allowPrivate: () => inside.input.checked,
      async save(): Promise<IntegrationView | null> {
        const input: SaveIntegration = {
          ...(i ? { id: i.id } : {}),
          name: name.value,
          type,
          allowedIps: ips.value.split(/[\s,;]+/).filter(Boolean),
          perMinute: perMinute.valueAsNumber,
          callbackUrl: callbackOf(type, site.value) || null,
          allowPrivate: inside.input.checked,
          activationBy: sender.value as SaveIntegration["activationBy"],
        };
        const saved = await call("integrations.save", input);
        // A refused field may be among the ones that are folded away.
        if (!saved && more.querySelector(".field-error")) more.open = true;
        return saved && saved.value;
      },
    };
  }

  function create() {
    turn++;
    const form = fields(null);
    const title = heading(t("ui.integrations.add"));
    const save = button(
      t("ui.integrations.create"),
      async () => {
        const saved = await form.save();
        if (!saved) return;
        const key = await call("integrations.new_key", { id: saved.id });
        const secret =
          key && (await call("integrations.new_secret", { id: saved.id }));
        await detail(saved.id, { ...key?.value, ...secret?.value });
      },
      "primary",
    );
    const card = h(
      "section",
      { className: "card" },
      title,
      ...form.nodes,
      h(
        "div",
        { className: "row end" },
        button(t("ui.common.cancel"), () => list()),
        save,
      ),
    );
    onEnter(card, save);
    show(title, card);
  }

  async function detail(id: string, fresh: Fresh = {}): Promise<void> {
    const mine = ++turn;
    const got = await call("integrations.list", {});
    const i = got?.value.integrations.find((x) => x.id === id);
    const log = i && (await requests(i));
    // A key is said once: it is shown even to who went elsewhere.
    if (mine !== turn && !fresh.key && !fresh.secret) return;
    if (!got || !i || !log) {
      // The key is said once: it stays on the page even when the rest cannot be read.
      const parts = Object.entries(fresh).map(([name, value]) =>
        copyField(ctx, t(`ui.integrations.${name}`), value),
      );
      return show(
        null,
        back(),
        ...parts,
        button(t("ui.common.retry"), () => detail(id, fresh)),
      );
    }
    const title = heading(i.name);
    const head = h("div", { className: "row" }, title, status(i));
    if (i.disabled_at)
      return show(
        title,
        back(),
        head,
        notice(t("ui.integrations.is_off", { when: when(ctx, i.disabled_at) })),
        turnOn(i),
        log,
      );
    let works = check(i);
    const checked = (now: HTMLElement) => {
      works.replaceWith(now);
      works = now;
    };
    const { panelUrl } = got.value;
    const renewed = (made: Fresh) => {
      Object.assign(fresh, made);
      if (mine !== turn) return detail(id, fresh);
      if (made.key) {
        i.last_seen_at = null;
        head.replaceChildren(title, status(i));
        checked(check(i));
      }
      // Only the steps: the settings below may be half written.
      const old = steps;
      steps = connect(i, panelUrl, fresh, renewed);
      old.replaceWith(steps);
    };
    let steps = connect(i, panelUrl, fresh, renewed);
    show(
      title,
      back(),
      head,
      steps,
      works,
      edit(i, fresh, (saved) => {
        // The test is only there with an address, and what it said was of the one before.
        Object.assign(i, saved);
        checked(check(i));
      }),
      log,
      h(
        "div",
        { className: "row" },
        button(t("ui.integrations.off"), async () => {
          const yes = await confirm(ctx, {
            title: t("ui.integrations.off_ask", { name: i.name }),
            text: t("ui.integrations.off_text"),
            action: t("ui.integrations.off"),
            danger: true,
          });
          const now = turn;
          const done = yes && (await call("integrations.disable", { id }));
          if (done && now === turn) await detail(id);
        }),
      ),
    );
  }

  /** Its address may have changed since: it is written here, before it comes back. */
  function turnOn(i: IntegrationView) {
    const form = fields(i);
    const on = button(
      t("ui.integrations.on"),
      async () => {
        if (!(await form.save())) return;
        const made = await call("integrations.new_key", {
          id: i.id,
          allowPrivate: form.allowPrivate(),
        });
        if (made) await detail(i.id, made.value);
      },
      "primary",
    );
    const card = h(
      "section",
      { className: "card" },
      h("p", null, t("ui.integrations.on_text")),
      ...form.nodes,
      h("div", { className: "row end" }, on),
    );
    onEnter(card, on);
    return card;
  }

  /** What to put in the billing, step by step. */
  function connect(
    i: IntegrationView,
    panelUrl: string,
    fresh: Fresh,
    renewed: (made: Fresh) => unknown,
  ) {
    const names: Record<"key" | "secret", string> =
      i.type === "whmcs"
        ? { key: "Password", secret: "Access Hash" }
        : {
            key: t("ui.integrations.key"),
            secret: t("ui.integrations.secret"),
          };
    const once = (what: "key" | "secret", kept: string) => {
      const value = fresh[what];
      if (value) return copyField(ctx, names[what], value);
      const renew = button(t(`ui.integrations.new_${what}`), async () => {
        const inUse = what === "secret" || i.key_prefix;
        const yes =
          !inUse ||
          (await confirm(ctx, {
            title: t(`ui.integrations.new_${what}_ask`),
            text: t(`ui.integrations.new_${what}_text`),
            action: t(`ui.integrations.new_${what}`),
          }));
        if (!yes) return;
        const made = await call(`integrations.new_${what}`, { id: i.id });
        if (made) await renewed(made.value);
      });
      return h(
        "div",
        { className: "row between" },
        h(
          "div",
          { className: "kept" },
          h("strong", null, names[what]),
          h("p", { className: "muted" }, kept),
        ),
        renew,
      );
    };
    const key = once(
      "key",
      i.key_prefix
        ? t("ui.integrations.key_kept", { prefix: i.key_prefix })
        : t("ui.integrations.key_none"),
    );
    const secret = once("secret", t("ui.integrations.secret_kept"));
    const born = !!(fresh.key || fresh.secret);
    const copyNow = born
      ? [notice(h("p", { role: "status" }, t("ui.integrations.once")), "warn")]
      : [];
    const look = t("ui.integrations.check");
    const steps =
      i.type === "whmcs"
        ? [
            [t("ui.integrations.whmcs.module", WHMCS)],
            [
              t("ui.integrations.whmcs.server", WHMCS),
              copyField(ctx, "Hostname", panelUrl.replace(/^https?:\/\//, "")),
              ...copyNow,
              key,
              secret,
            ],
            [
              t("ui.integrations.whmcs.test", {
                button: "Test Connection",
                look,
              }),
            ],
            [t("ui.integrations.whmcs.product", WHMCS)],
          ]
        : [
            [
              t("ui.integrations.api.address"),
              copyField(
                ctx,
                t("ui.integrations.api.url"),
                `${panelUrl}/api/extensions/hosting/hooks/billing/v1`,
              ),
            ],
            [
              t("ui.integrations.api.key", {
                header: "Authorization: Bearer",
              }),
              ...copyNow,
              key,
            ],
            [t("ui.integrations.api.test", { path: "GET /ping", look })],
            [
              t("ui.integrations.api.notices", {
                header: "X-Deplo-Signature",
              }),
              secret,
            ],
          ];
    return h(
      "details",
      { className: "card", open: born || !i.last_seen_at },
      h(
        "summary",
        null,
        h("h2", null, t("ui.integrations.connect", { name: i.name })),
      ),
      h(
        "ol",
        null,
        ...steps.map(([text, ...rest]) =>
          h(
            "li",
            null,
            h("div", { className: "stack" }, h("p", null, text), ...rest),
          ),
        ),
      ),
    );
  }

  /** Whether each side reaches the other. */
  function check(i: IntegrationView) {
    const seen = h("p", { role: "status" }, called(i));
    const answer = h("div", { className: "stack", role: "status" });
    const reach = button(t("ui.integrations.check"), async () => {
      const got = await call("integrations.list", {});
      const now = got?.value.integrations.find((x) => x.id === i.id);
      if (!now) return;
      seen.textContent = called(now);
      Object.assign(i, now);
      root.querySelector("h2 + .badge")?.replaceWith(status(i));
    });
    const test = button(t("ui.integrations.test"), async () => {
      answer.replaceChildren();
      const sent = await call("integrations.test", { id: i.id });
      if (!sent) return;
      const said = sent.value.answer;
      answer.replaceChildren(
        said === null
          ? notice(t("ui.integrations.test_ok"), "good")
          : notice(
              h(
                "div",
                null,
                h("p", null, t("ui.integrations.test_refused")),
                h("p", { className: "mono" }, said),
              ),
              "bad",
            ),
      );
    });
    return h(
      "section",
      { className: "card" },
      h("h2", null, t("ui.integrations.works")),
      seen,
      h("div", { className: "row" }, reach, !!i.callback_url && test),
      answer,
    );
  }

  function edit(
    i: IntegrationView,
    fresh: Fresh,
    after: (saved: IntegrationView) => unknown,
  ) {
    const form = fields(i);
    const said = h("span", { role: "status", className: "muted" });
    const save = button(
      t("ui.common.save"),
      async () => {
        said.textContent = "";
        const mine = turn;
        const saved = await form.save();
        if (!saved || mine !== turn) return;
        // The steps change with the kind of billing.
        if (saved.type !== i.type) return void (await detail(i.id, fresh));
        const title = root.querySelector("h2");
        if (title) title.textContent = saved.name;
        after(saved);
        said.textContent = t("ui.common.saved");
      },
      "primary",
    );
    const card = h(
      "section",
      { className: "card" },
      h("h2", null, t("ui.settings.title")),
      ...form.nodes,
      h("div", { className: "row end" }, said, save),
    );
    onEnter(card, save);
    return card;
  }

  async function requests(i: IntegrationView): Promise<HTMLElement> {
    const box = h("section", { className: "stack" });
    const result = (r: BillingRequestRow) =>
      h(
        "div",
        null,
        r.status < 400
          ? badge(t("ui.integrations.accepted"), "good")
          : badge(t("ui.integrations.refused"), "bad"),
        !!r.code && h("p", null, sayOr(t, `ui.error.${r.code}`, r.code)),
      );
    async function load(page: number) {
      const got = await call("integrations.requests", { id: i.id, page });
      if (!got) return;
      const { rows } = got.value;
      box.replaceChildren(
        h("h2", null, t("ui.integrations.requests")),
        rows.length
          ? table(
              t("ui.integrations.requests"),
              ["when", "result", "order", "request", "from", "times"].map((c) =>
                t(`ui.integrations.column.${c}`),
              ),
              rows.map((r) => [
                when(ctx, r.at),
                result(r),
                r.order_id ?? "-",
                h(
                  "span",
                  { className: "mono" },
                  `${r.method} ${r.path}: ${r.status}`,
                ),
                r.ip ?? "-",
                r.count.toLocaleString(ui.lang),
              ]),
            )
          : empty(t("ui.integrations.requests_none")),
        pager(ctx, got.value, load) ?? "",
      );
    }
    await load(0);
    return box;
  }

  await list();
}
