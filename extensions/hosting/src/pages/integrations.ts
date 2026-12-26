import { cable } from "../shared/art";
import { integrationBones } from "../shared/bones";
import { icon } from "../shared/flat";
import {
  badge,
  button,
  choices,
  confirm,
  copyField,
  type Ctx,
  empty,
  field,
  h,
  head,
  notice,
  pager,
  saveBar,
  select,
  table,
  tabs,
  tip,
  toast,
  when,
  wizard,
} from "../shared/kit";
import type {
  BillingRequestRow,
  IntegrationRow,
  Result,
} from "../shared/types";
import type {
  IntegrationList,
  IntegrationView,
  SaveIntegration,
} from "../staff/integrations";

const POLL_MS = 4_000;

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

type StepName = "type" | "address" | "module" | "values" | "try";
const stepsOf = (type: Kind): StepName[] =>
  type === "whmcs"
    ? ["type", "address", "module", "values", "try"]
    : ["type", "address", "values", "try"];

export async function render(ctx: Ctx) {
  const { ui, root, actions, t, call } = ctx;
  // Counts the views asked for: one that comes late never covers the next.
  let turn = 0;
  let panelUrl = "";
  const show = (...parts: (Node | string)[]) => {
    actions.replaceChildren();
    root.replaceChildren(...parts);
    root.querySelector("h2")?.focus();
  };
  const status = (i: IntegrationView) =>
    i.disabled_at
      ? badge(t("ui.integrations.status.off"))
      : i.last_seen_at
        ? badge(t("ui.integrations.status.on"), "good")
        : badge(t("ui.integrations.status.waiting"), "warn");
  const called = (i: IntegrationView) =>
    i.last_seen_at
      ? t("ui.integrations.called", { when: when(ctx, i.last_seen_at) })
      : t("ui.integrations.not_called");
  const mark = (type: Kind) =>
    h(
      "span",
      { className: "tile" },
      icon(type === "whmcs" ? "receipt" : "code"),
    );

  async function list(): Promise<void> {
    const mine = ++turn;
    actions.replaceChildren();
    root.replaceChildren(integrationBones(ctx));
    const got = await call("integrations.list", {});
    if (mine !== turn) return;
    if (!got)
      return root.replaceChildren(button(t("ui.common.retry"), () => list()));
    const { integrations } = got.value;
    panelUrl = got.value.panelUrl;
    const add = button(t("ui.integrations.add"), create, "primary", "plus");
    if (!integrations.length)
      return root.replaceChildren(
        empty(
          "integrations",
          t("ui.integrations.none"),
          t("ui.integrations.none_text"),
          add,
        ),
      );
    actions.replaceChildren(add);
    const on = integrations.filter((i) => !i.disabled_at);
    root.replaceChildren(
      h(
        "div",
        { className: "lines" },
        ...[...on, ...integrations.filter((i) => i.disabled_at)].map((i) => {
          const open = button(t("ui.integrations.open"), () => detail(i.id));
          open.className = "link more";
          return h(
            "div",
            { className: "line" },
            mark(i.type),
            h(
              "div",
              { className: "grow" },
              h("strong", null, i.name),
              h(
                "p",
                { className: "muted small" },
                i.last_seen_at && !i.disabled_at
                  ? called(i)
                  : t(`ui.integrations.type.${i.type}`),
              ),
            ),
            status(i),
            open,
          );
        }),
      ),
    );
  }

  /** The fields of an integration, and what they say now. */
  function fields(i: IntegrationView | null, picked?: () => unknown) {
    let type: Kind = i?.type ?? "whmcs";
    const name = h("input", { value: i?.name ?? WHMCS.name, maxLength: 100 });
    const site = h("input", {
      value: siteOf(type, i?.callback_url ?? null),
      inputMode: "url",
      autocomplete: "off",
      spellcheck: false,
      placeholder: "https://billing.example.com",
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
    const kind = choices<Kind>(
      t("ui.integrations.type"),
      (["whmcs", "custom"] as const).map((value) => ({
        value,
        label: t(`ui.integrations.type.${value}`),
        text: t(`ui.integrations.type_text.${value}`),
        mark: mark(value),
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
        picked?.();
      },
      "type",
    );
    const inside = h("input", { type: "checkbox", checked: !!i?.private });
    const ips = h("textarea", {
      value: (JSON.parse(i?.allowed_ips_json ?? "[]") as string[]).join("\n"),
      rows: 3,
      className: "mono",
      spellcheck: false,
    });
    const perMinute = h("input", {
      type: "number",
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
        { className: "stack wide" },
        h(
          "div",
          { className: "columns" },
          field(t("ui.integrations.sender"), sender, {
            name: "activationBy",
            hint: t("ui.integrations.sender_hint"),
          }),
          field(t("ui.integrations.per_minute"), perMinute, {
            name: "perMinute",
            hint: t("ui.integrations.per_minute_hint"),
          }),
        ),
        field(t("ui.integrations.ips"), ips, {
          name: "allowedIps",
          hint: t("ui.integrations.ips_hint"),
        }),
      ),
    );
    const input = (): SaveIntegration => ({
      ...(i ? { id: i.id } : {}),
      name: name.value,
      type,
      allowedIps: ips.value.split(/[\s,;]+/).filter(Boolean),
      perMinute: perMinute.valueAsNumber,
      callbackUrl: callbackOf(type, site.value) || null,
      allowPrivate: inside.checked,
      activationBy: sender.value as SaveIntegration["activationBy"],
    });
    return {
      kind,
      where: h(
        "div",
        { className: "stack wide" },
        h(
          "div",
          { className: "columns" },
          field(t("ui.integrations.name"), name, { name: "name" }),
          address,
        ),
        h(
          "div",
          { "data-field": "allowPrivate", className: "field" },
          h(
            "div",
            { className: "label" },
            h(
              "label",
              { className: "check" },
              inside,
              t("ui.integrations.private"),
            ),
            tip(
              "private-hint",
              t("ui.integrations.private_hint"),
              t("ui.common.info"),
            ),
          ),
        ),
        more,
      ),
      type: () => type,
      allowPrivate: () => inside.checked,
      input,
      async save(): Promise<IntegrationView | null> {
        const saved = await call("integrations.save", input());
        // A refused field may be among the ones that are folded away.
        if (!saved && more.querySelector(".field-error")) more.open = true;
        return saved && saved.value;
      },
    };
  }

  /** What each step is about, in the words of the billing system it is for. */
  const says = (type: Kind, step: StepName) =>
    ({
      type: null,
      address: null,
      module: t("ui.integrations.whmcs.module", WHMCS),
      values:
        type === "whmcs"
          ? t("ui.integrations.whmcs.server", WHMCS)
          : t("ui.integrations.api.key", { header: "Authorization: Bearer" }),
      try: t(`ui.integrations.${type === "whmcs" ? "whmcs" : "api"}.test`, {
        button: "Test Connection",
        path: "GET /ping",
      }),
    })[step];
  const around = (
    type: Kind,
    step: StepName,
    site: string | null,
    open: (n: number) => boolean,
  ) => {
    const steps = stepsOf(type);
    const at = steps.indexOf(step);
    const said: Partial<Record<StepName, string | null>> = {
      type: t(`ui.integrations.type.${type}`),
      address: site,
    };
    return {
      name: t("ui.integrations.add"),
      steps: steps.map((s, n) => ({
        label: t(`ui.integrations.step.${s}`),
        done: n < at,
        open: n < at && open(n),
        said: n < at ? said[s] : null,
      })),
      at,
      title: t(`ui.integrations.step.${step}`),
      text: says(type, step),
    };
  };

  /** The first half: which billing it is, and where. */
  function create() {
    turn++;
    const form = fields(null, () => {
      // Who picks with the arrows stays on the choices.
      const held = document.activeElement as HTMLElement | null;
      step("type");
      held?.focus();
    });
    const make = button(
      t("ui.integrations.create"),
      async () => {
        const saved = await form.save();
        if (!saved) return;
        const key = await call("integrations.new_key", { id: saved.id });
        const secret =
          key && (await call("integrations.new_secret", { id: saved.id }));
        const { key_prefix } = saved;
        connect(
          { ...saved, key_prefix: key?.value.key.slice(0, 12) ?? key_prefix },
          {
            ...key?.value,
            ...secret?.value,
          },
        );
      },
      "primary",
    );
    onEnter(form.where, make);
    function step(at: "type" | "address") {
      show(
        wizard({
          ...around(form.type(), at, null, () => true),
          art: cable("apart"),
          go: () => step("type"),
          body: [at === "type" ? form.kind : form.where],
          back:
            at === "type"
              ? button(t("ui.common.cancel"), () => list(), "ghost")
              : button(t("ui.common.back"), () => step("type"), "ghost"),
          on: [
            at === "type"
              ? button(
                  t("ui.common.forward"),
                  () => step("address"),
                  "primary",
                  "arrow-right",
                )
              : make,
          ],
        }),
      );
    }
    step("type");
  }

  /** The second half: what to put in the billing, until it calls. */
  function connect(i: IntegrationView, fresh: Fresh, from?: StepName) {
    const mine = ++turn;
    const steps = stepsOf(i.type);
    const later = button(
      t("ui.integrations.later"),
      () => detail(i.id, fresh),
      "ghost",
    );
    const values = connection(i, fresh);
    let watching = false;
    function step(at: StepName) {
      const n = steps.indexOf(at);
      show(
        wizard({
          // What is before them is kept already: it changes in the settings.
          ...around(
            i.type,
            at,
            siteOf(i.type, i.callback_url) || null,
            (to) => to > 1,
          ),
          art: cable(at === "module" ? "apart" : "joined"),
          go: (to) => step(steps[to]),
          body: [at === "values" && values],
          back: later,
          on: [
            at === "try"
              ? button(t("ui.integrations.check"), look, "primary")
              : button(
                  t("ui.common.forward"),
                  () => step(steps[n + 1]),
                  "primary",
                  "arrow-right",
                ),
            n > 2 &&
              button(t("ui.common.back"), () => step(steps[n - 1]), "ghost"),
          ],
        }),
      );
      if (at !== "try" || watching) return;
      watching = true;
      setTimeout(watch, POLL_MS);
    }
    const seen = (now?: IntegrationView) => {
      if (mine !== turn || !now?.last_seen_at) return false;
      turn++;
      show(
        wizard({
          art: cable("live"),
          title: t("ui.integrations.status.on"),
          text:
            i.type === "whmcs"
              ? t("ui.integrations.whmcs.product", WHMCS)
              : t("ui.integrations.api.product"),
          on: [
            button(
              t("ui.integrations.finish"),
              () => detail(i.id, fresh),
              "primary",
            ),
          ],
        }),
      );
      return true;
    };
    async function look() {
      const got = await call("integrations.list", {});
      if (!got || seen(got.value.integrations.find((x) => x.id === i.id)))
        return;
      if (mine === turn) toast(t("ui.integrations.not_called"));
    }
    /** The page sees the first call by itself. */
    async function watch() {
      if (mine !== turn || !root.querySelector(".wizard")) return;
      const got = document.hidden
        ? null
        : await ui
            .call<Result<IntegrationList>>("integrations.list", {})
            .catch(() => null);
      if (!got?.ok || !seen(got.value.integrations.find((x) => x.id === i.id)))
        setTimeout(watch, POLL_MS);
    }
    step(from ?? steps[2]);
  }

  /** What the billing needs: an address, and the key and the secret while they can be seen. */
  function connection(
    i: IntegrationView,
    fresh: Fresh,
    renewed?: (made: Fresh) => unknown,
  ): HTMLElement {
    const box = h("div", { className: "stack wide" });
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
        if (!made) return;
        Object.assign(fresh, made.value);
        draw();
        await renewed?.(made.value);
      });
      return h(
        "div",
        { className: "row between" },
        h(
          "div",
          { className: "stack tight" },
          h(
            "div",
            { className: "label" },
            h("strong", null, names[what]),
            tip(`${what}-kept`, t("ui.integrations.kept"), names[what]),
          ),
          h("span", { className: "muted mono" }, kept),
        ),
        renew,
      );
    };
    const draw = () =>
      box.replaceChildren(
        ...(fresh.key || fresh.secret
          ? [
              notice(
                h("p", { role: "status" }, t("ui.integrations.once")),
                "warn",
              ),
            ]
          : []),
        i.type === "whmcs"
          ? copyField(ctx, "Hostname", panelUrl.replace(/^https?:\/\//, ""))
          : copyField(
              ctx,
              t("ui.integrations.api.url"),
              `${panelUrl}/api/extensions/hosting/hooks/billing/v1`,
            ),
        once(
          "key",
          i.key_prefix ? `${i.key_prefix}…` : t("ui.integrations.key_none"),
        ),
        once("secret", "••••••••"),
        ...(i.type === "custom"
          ? [
              h(
                "p",
                { className: "muted small" },
                t("ui.integrations.api.notices", {
                  header: "X-Deplo-Signature",
                }),
              ),
            ]
          : []),
      );
    draw();
    return box;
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
        h(
          "div",
          { className: "row" },
          button(t("ui.common.back"), () => list(), "ghost", "arrow-left"),
        ),
        ...parts,
        button(t("ui.common.retry"), () => detail(id, fresh)),
      );
    }
    panelUrl = got.value.panelUrl;
    const above = (...acts: Node[]) =>
      head(ctx, i.name, {
        back: () => list(),
        beside: [status(i)],
        sub:
          i.name !== t(`ui.integrations.type.${i.type}`) &&
          t(`ui.integrations.type.${i.type}`),
        actions: acts,
      });
    if (i.disabled_at)
      return show(
        above(),
        notice(t("ui.integrations.is_off", { when: when(ctx, i.disabled_at) })),
        turnOn(i),
        h("h2", null, t("ui.integrations.requests")),
        log,
      );
    let state = standing(i, fresh);
    const restate = () => {
      const now = standing(i, fresh);
      state.replaceWith(now);
      state = now;
      root.querySelector(".badge")?.replaceWith(status(i));
    };
    const keys = h("section", { className: "stack wide narrow" });
    const drawKeys = () =>
      keys.replaceChildren(
        connection(i, fresh, (made) => {
          if (mine !== turn) return detail(id, fresh);
          if (!made.key) return;
          i.key_prefix = made.key.slice(0, 12);
          i.last_seen_at = null;
          restate();
        }),
        h(
          "div",
          { className: "row" },
          button(t("ui.integrations.connect"), () =>
            connect(i, fresh, stepsOf(i.type)[2]),
          ),
        ),
      );
    drawKeys();
    show(
      above(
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
      state,
      tabs([
        { label: t("ui.integrations.tab.requests"), node: log },
        { label: t("ui.integrations.tab.connection"), node: keys },
        {
          label: t("ui.settings.title"),
          node: edit(i, fresh, (saved) => {
            // The test is only there with an address, and what it said was of the one before.
            Object.assign(i, saved);
            restate();
          }),
        },
      ]),
    );
  }

  /** Its address may have changed since: it is written here, before it comes back. */
  function turnOn(i: IntegrationView) {
    const form = fields(i);
    const on = button(
      t("ui.integrations.on"),
      async () => {
        const saved = await form.save();
        if (!saved) return;
        const made = await call("integrations.new_key", {
          id: i.id,
          allowPrivate: form.allowPrivate(),
        });
        if (!made) return;
        const { key } = made.value;
        connect(
          {
            ...saved,
            disabled_at: null,
            last_seen_at: null,
            key_prefix: key.slice(0, 12),
          },
          made.value,
          "values",
        );
      },
      "primary",
    );
    const card = h(
      "section",
      { className: "stack wide narrow" },
      h("p", { className: "muted" }, t("ui.integrations.on_text")),
      form.where,
      h("div", { className: "row" }, on),
    );
    onEnter(card, on);
    return card;
  }

  /** Whether each side reaches the other, drawn. */
  function standing(i: IntegrationView, fresh: Fresh) {
    const answer = h("div", { className: "stack", role: "status" });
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
      { className: "stack" },
      h(
        "div",
        { className: "banner" },
        h(
          "div",
          { className: "stack" },
          h("h3", null, called(i)),
          h(
            "div",
            { className: "row" },
            !i.last_seen_at &&
              button(
                t("ui.integrations.continue"),
                () => connect(i, fresh),
                "primary",
              ),
            !!i.callback_url && test,
          ),
          answer,
        ),
        cable(i.last_seen_at ? "live" : "joined"),
      ),
    );
  }

  function edit(
    i: IntegrationView,
    fresh: Fresh,
    after: (saved: IntegrationView) => unknown,
  ) {
    const pane = h("div", { className: "stack wide" });
    function draw() {
      const form = fields(i);
      let kept = JSON.stringify(form.input());
      const card = h(
        "section",
        { className: "stack wide narrow" },
        form.kind,
        form.where,
      );
      async function save() {
        const mine = turn;
        const saved = await form.save();
        if (!saved || mine !== turn) return false;
        toast(t("ui.common.saved"));
        // What it is called on its own pages changes with the kind of billing.
        if (saved.type !== i.type) {
          await detail(i.id, fresh);
          return true;
        }
        kept = JSON.stringify(form.input());
        const title = root.querySelector("h2");
        if (title) title.textContent = saved.name;
        after(saved);
        return true;
      }
      const isChanged = () => JSON.stringify(form.input()) !== kept;
      // The pane stays the same one: it is what its tab shows and hides.
      pane.replaceChildren(card, saveBar(ctx, card, save, draw, isChanged));
    }
    draw();
    return pane;
  }

  async function requests(i: IntegrationView): Promise<HTMLElement> {
    const box = h("section", { className: "stack" });
    const result = (r: BillingRequestRow) =>
      h(
        "div",
        { className: "stack tight" },
        h(
          "div",
          null,
          r.status < 400
            ? badge(t("ui.integrations.accepted"), "good")
            : badge(t("ui.integrations.refused"), "bad"),
        ),
        !!r.code &&
          h(
            "p",
            { className: "muted small" },
            sayOr(t, `ui.error.${r.code}`, r.code),
          ),
      );
    async function load(page: number) {
      const got = await call("integrations.requests", { id: i.id, page });
      if (!got) return;
      const { rows } = got.value;
      box.replaceChildren(
        rows.length
          ? table(
              t("ui.integrations.requests"),
              ["request", "result", "order", "from", "when"].map((c) =>
                t(`ui.integrations.column.${c}`),
              ),
              rows.map((r) => [
                h(
                  "div",
                  { className: "row" },
                  h(
                    "span",
                    { className: "mono" },
                    `${r.method} ${r.path}: ${r.status}`,
                  ),
                  r.count > 1 && badge(`×${r.count.toLocaleString(ui.lang)}`),
                ),
                result(r),
                r.order_id ?? "-",
                r.ip ?? "-",
                when(ctx, r.at),
              ]),
            )
          : empty("requests", t("ui.integrations.requests_none")),
        pager(ctx, got.value, load) ?? "",
      );
    }
    await load(0);
    return box;
  }

  await list();
}
