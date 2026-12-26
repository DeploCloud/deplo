import type { InstanceTemplate } from "@deplocloud/sdk/manifest";
import {
  badge,
  button,
  confirm,
  type Ctx,
  empty,
  field,
  h,
  notice,
  select,
  skeleton,
  table,
} from "../shared/kit";
import {
  ADDON_NAMES,
  type AddonName,
  type IpKind,
  LIMIT_NAMES,
  type LimitName,
  type Mode,
  type ProductRow,
  rangeOf,
} from "../shared/types";
import { MAX_IPS } from "../staff/products";

/** What people read for one unit of a limit: 1000 millis are a core, 1024 MB are a GB. */
const SCALE: Partial<Record<LimitName, number>> = {
  cpu_millis: 1000,
  memory_mb: 1024,
};
const UNITS: Partial<Record<LimitName, string>> = {
  cpu_millis: "ui.products.unit.cpu",
  memory_mb: "ui.products.unit.gb",
  disk_gb: "ui.products.unit.gb",
  backup_gb: "ui.products.unit.gb",
  bandwidth_mbit: "ui.products.unit.mbit",
};
const shown = (limit: LimitName, n: number) =>
  Number((n / (SCALE[limit] ?? 1)).toFixed(3));

/** A quantity of a limit in the person's numbers, with its unit. */
export const amount = ({ ui, t }: Ctx, limit: LimitName, n: number) => {
  const number = shown(limit, n).toLocaleString(ui.lang, {
    maximumFractionDigits: 2,
  });
  const unit = UNITS[limit];
  return unit ? `${number} ${t(unit)}` : number;
};

/** Many things to pick one from: a box that narrows the list, when it is long. */
export function picker<V extends string>(
  { t }: Ctx,
  label: string,
  options: { value: V; label: string; disabled?: boolean }[],
  value: V | "",
  onPick: (value: V | "") => unknown,
  more: { name?: string; hint?: string } = {},
): HTMLElement {
  const none = { value: "" as const, label: t("ui.products.pick") };
  let picked = value;
  const box = h("div", { className: "ps-picker" });
  const draw = (words: string) => {
    const has = words.trim().toLowerCase();
    const list = options.filter(
      (o) => o.value === picked || o.label.toLowerCase().includes(has),
    );
    const node = select<V | "">([none, ...list], picked, (v) => {
      picked = v;
      onPick(v);
    });
    node.ariaLabel = label;
    box.replaceChildren(node);
  };
  draw("");
  const find = h("input", {
    type: "search",
    placeholder: t("ui.common.search"),
    ariaLabel: `${t("ui.common.search")}: ${label}`,
  });
  find.oninput = () => draw(find.value);
  return h(
    "div",
    { className: "field", ...(more.name ? { "data-field": more.name } : {}) },
    h("span", null, label),
    options.length > 10 && find,
    box,
    more.hint && h("p", { className: "muted" }, more.hint),
  );
}

type Draft = Omit<
  ProductRow,
  "active" | "created_at" | "updated_at" | "inputs_json" | "addons_json"
> & { inputs: Record<string, string>; addons: AddonName[] };

const NEW: Draft = {
  id: "",
  name: "",
  mode: "app",
  template_slug: null,
  variant_slug: null,
  inputs: {},
  cpu_millis: null,
  memory_mb: null,
  processes: null,
  disk_gb: null,
  backup_gb: null,
  bandwidth_mbit: null,
  apps: null,
  databases: null,
  ip_kind: "shared",
  ip_count: 1,
  addons: [],
  upgrade_url: null,
};
/** A single app is one App: how many it may have is only for a package. */
const inMode = (mode: Mode, name: AddonName) =>
  mode === "managed" || (name !== "apps" && name !== "databases");

export function render(ctx: Ctx) {
  const { root, t, call } = ctx;
  let templates: InstanceTemplate[] | null = null;
  // Counts the forms opened: a list that comes late never takes one off the page.
  let forms = 0;
  const loadTemplates = async () =>
    (templates ??= (await call("products.templates", {}))?.value ?? null);

  async function list(done?: Node): Promise<void> {
    root.replaceChildren(skeleton(ctx));
    const got = await call("products.list", {});
    if (!got)
      return root.replaceChildren(
        button(t("ui.common.retry"), () => list(done)),
      );
    const add = button(t("ui.products.new"), () => edit(null), "primary");
    root.replaceChildren(
      ...(done ? [done] : []),
      ...(got.value.length
        ? [
            h("div", { className: "row" }, add),
            table(
              t("ui.products.title"),
              [
                t("ui.products.col.product"),
                t("ui.products.col.sells"),
                t("ui.products.col.limits"),
                t("ui.products.col.address"),
                t("ui.products.col.state"),
                "",
              ],
              got.value.map(row),
            ),
          ]
        : [empty(t("ui.products.empty"), add)]),
    );
  }

  const row = (p: ProductRow) => [
    h(
      "div",
      null,
      h("div", null, p.name),
      h("div", { className: "muted mono" }, p.id),
    ),
    h(
      "div",
      null,
      h("div", null, t(`ui.common.mode.${p.mode}`)),
      p.template_slug &&
        h(
          "div",
          { className: "muted" },
          `${p.template_slug}, ${p.variant_slug}`,
        ),
    ),
    h(
      "div",
      { className: "ps-nowrap" },
      ...LIMIT_NAMES.filter((l) => p[l] !== null).map((l) =>
        h(
          "div",
          null,
          h("span", { className: "muted" }, `${t(`ui.common.limit.${l}`)}: `),
          amount(ctx, l, p[l]!),
        ),
      ),
      unlimited(p) && t("ui.common.not_sold"),
    ),
    p.ip_kind === "shared"
      ? t("ui.common.ip.shared")
      : `${t("ui.common.ip.dedicated")}: ${p.ip_count}`,
    p.active ? badge(t("ui.products.on"), "good") : badge(t("ui.products.off")),
    h(
      "div",
      { className: "row ps-actions" },
      button(t("ui.common.edit"), () => edit(p)),
      p.active
        ? button(t("ui.products.stop"), () => stop(p))
        : button(t("ui.products.start"), () => start(p)),
    ),
  ];

  type Limited = Pick<ProductRow, "name" | (typeof LIMIT_NAMES)[number]>;
  const unlimited = (p: Limited) => LIMIT_NAMES.every((l) => p[l] === null);
  const sureToSell = (p: Limited) =>
    !unlimited(p) ||
    confirm(ctx, {
      title: t("ui.products.start_title", { name: p.name }),
      text: t("ui.products.start_text"),
      action: t("ui.products.start"),
    });
  async function start(p: ProductRow) {
    if (await sureToSell(p)) await activate(p, true);
  }
  async function activate(p: ProductRow, active: boolean) {
    const mine = forms;
    const done = await call("products.activate", { id: p.id, active });
    if (done && mine === forms) await list();
  }
  async function stop(p: ProductRow) {
    const sure = await confirm(ctx, {
      title: t("ui.products.stop_title", { name: p.name }),
      text: t("ui.products.stop_text"),
      action: t("ui.products.stop"),
    });
    if (sure) await activate(p, false);
  }

  async function edit(old: ProductRow | null) {
    forms++;
    if (!templates) {
      root.replaceChildren(skeleton(ctx, 6));
      // A package can be written all the same.
      await loadTemplates();
    }
    const d: Draft = old
      ? {
          ...old,
          inputs: JSON.parse(old.inputs_json),
          addons: JSON.parse(old.addons_json),
        }
      : { ...NEW, inputs: {}, addons: [] };
    const text = (
      value: string,
      set: (value: string) => void,
      props: object = {},
    ) => {
      const node = h("input", { value, ...props });
      node.oninput = () => set(node.value);
      return node;
    };

    const app = h("div", { className: "ps-stack" });
    const limits = h("div", { className: "ps-columns" });
    const address = h("div", { className: "ps-columns" });
    const extras = h("fieldset", {
      className: "ps-extras",
      "data-field": "addons_json",
    });
    const variant = () =>
      templates
        ?.find((a) => a.slug === d.template_slug)
        ?.variants.find((v) => v.slug === d.variant_slug);

    function drawApp() {
      app.hidden = d.mode !== "app";
      const apps = templates;
      if (!apps) {
        app.replaceChildren(
          notice(t("ui.products.no_catalog"), "warn"),
          button(t("ui.common.retry"), async () => {
            if (await loadTemplates()) drawApp();
          }),
        );
        return;
      }
      const asks = (v: InstanceTemplate["variants"][number]) =>
        v.inputs.some((i) => i.secret);
      const mark = (label: string, secret: boolean) =>
        secret ? `${label} (${t("ui.products.asks_secret")})` : label;
      const chosen = apps.find((a) => a.slug === d.template_slug);
      const one = variant();
      app.replaceChildren(
        ...[
          picker(
            ctx,
            t("ui.products.app"),
            apps.map((a) => ({
              value: a.slug,
              label: mark(a.name, a.variants.every(asks)),
              disabled: a.variants.every(asks),
            })),
            chosen ? chosen.slug : "",
            (slug) => {
              d.template_slug = slug || null;
              const sellable = apps
                .find((a) => a.slug === slug)
                ?.variants.filter((v) => !asks(v));
              d.variant_slug = sellable?.length === 1 ? sellable[0].slug : null;
              drawApp();
            },
            { name: "template_slug", hint: t("ui.products.secret_why") },
          ),
          d.template_slug &&
            !chosen &&
            notice(t("ui.products.gone", { app: d.template_slug }), "warn"),
          chosen &&
            picker(
              ctx,
              t("ui.products.variant"),
              chosen.variants.map((v) => ({
                value: v.slug,
                label: mark(v.name, asks(v)),
                disabled: asks(v),
              })),
              one ? one.slug : "",
              (slug) => {
                d.variant_slug = slug || null;
                drawApp();
              },
              { name: "variant_slug" },
            ),
          ...(one?.inputs ?? []).map((i) =>
            field(
              i.label || i.env,
              text(d.inputs[i.env] ?? "", (v) => (d.inputs[i.env] = v)),
              { name: `inputs.${i.env}`, hint: i.help },
            ),
          ),
        ].filter((n): n is HTMLElement => !!n),
      );
      drawAddress();
    }

    function drawLimits() {
      limits.replaceChildren(
        ...LIMIT_NAMES.filter((l) => inMode(d.mode, l)).map((l) => {
          const [min, max] = rangeOf(d.mode, l);
          const node = h("input", {
            type: "number",
            step: SCALE[l] ? "any" : "1",
            min: String(shown(l, min)),
            max: String(shown(l, max)),
            value: d[l] === null ? "" : String(shown(l, d[l])),
          });
          node.oninput = () => {
            const scale = SCALE[l];
            // What is not a number reads as empty, which is "no limit": 0 is refused instead.
            d[l] = node.validity.badInput
              ? 0
              : node.value === ""
                ? null
                : scale
                  ? Math.round(Number(node.value) * scale)
                  : Number(node.value);
          };
          const label = t(`ui.common.limit.${l}`);
          const unit = UNITS[l] && t(UNITS[l]);
          return field(
            unit && unit !== label ? `${label} (${unit})` : label,
            node,
            { name: l },
          );
        }),
      );
    }

    function drawAddress() {
      const ports = d.mode === "app" && !!variant()?.publishesPorts;
      if (ports) d.ip_kind = "dedicated";
      const kind = select<IpKind>(
        [
          { value: "shared", label: t("ui.common.ip.shared") },
          { value: "dedicated", label: t("ui.common.ip.dedicated") },
        ],
        d.ip_kind,
        (v) => {
          d.ip_kind = v;
          drawAddress();
        },
      );
      kind.disabled = ports;
      const count = h("input", {
        type: "number",
        min: "1",
        max: String(MAX_IPS),
        value: String(d.ip_count),
      });
      count.oninput = () => (d.ip_count = Number(count.value));
      address.replaceChildren(
        field(t("ui.products.address"), kind, {
          name: "ip_kind",
          hint: t(ports ? "ui.products.ports" : "ui.products.address_hint"),
        }),
        ...(d.ip_kind === "dedicated"
          ? [field(t("ui.products.count"), count, { name: "ip_count" })]
          : []),
      );
    }

    function drawExtras() {
      extras.replaceChildren(
        h("legend", null, t("ui.products.extras")),
        h("p", { className: "muted" }, t("ui.products.extras_hint")),
        h(
          "div",
          { className: "ps-checks" },
          ...ADDON_NAMES.filter((a) => inMode(d.mode, a)).map((a) => {
            const box = h("input", {
              type: "checkbox",
              checked: d.addons.includes(a),
            });
            box.onchange = () =>
              (d.addons = box.checked
                ? [...d.addons, a]
                : d.addons.filter((x) => x !== a));
            return h("label", null, box, t(`ui.common.limit.${a}`));
          }),
        ),
      );
    }

    const draw = () => {
      drawApp();
      drawLimits();
      drawAddress();
      drawExtras();
    };
    draw();

    async function save() {
      const { inputs, addons, ...product } = d;
      const kept = { ...product };
      if (d.mode === "app") kept.apps = kept.databases = null;
      if (old?.active && !unlimited(old) && !(await sureToSell(kept))) return;
      const saved = await call("products.save", {
        product: {
          ...kept,
          inputs_json: JSON.stringify(inputs),
          addons_json: JSON.stringify(addons.filter((a) => inMode(d.mode, a))),
          upgrade_url: product.upgrade_url?.trim() || null,
        },
        create: !old,
      });
      if (saved)
        await list(
          notice(
            t(saved.value.active ? "ui.common.saved" : "ui.products.saved_off"),
            "good",
          ),
        );
      else
        root.querySelector(".field-error")?.scrollIntoView({ block: "center" });
    }

    root.replaceChildren(
      h(
        "section",
        { className: "card" },
        h(
          "h2",
          { tabIndex: -1 },
          old
            ? t("ui.products.edit_title", { name: old.name })
            : t("ui.products.new"),
        ),
        old && notice(t("ui.products.sold_stay")),
        h(
          "div",
          { className: "ps-columns" },
          field(
            t("ui.products.name"),
            text(d.name, (v) => (d.name = v), { maxLength: 100 }),
            { name: "name" },
          ),
          field(
            t("ui.products.id"),
            text(d.id, (v) => (d.id = v.trim()), {
              maxLength: 64,
              readOnly: !!old,
              className: "mono",
              spellcheck: false,
              autocapitalize: "none",
            }),
            {
              name: "id",
              hint: t(old ? "ui.products.id_fixed" : "ui.products.id_hint"),
            },
          ),
          field(
            t("ui.products.mode"),
            select<Mode>(
              [
                { value: "app", label: t("ui.common.mode.app") },
                { value: "managed", label: t("ui.common.mode.managed") },
              ],
              d.mode,
              (v) => {
                d.mode = v;
                draw();
              },
            ),
            { name: "mode", hint: t("ui.products.mode_hint") },
          ),
        ),
        app,
        h(
          "div",
          null,
          h("h2", null, t("ui.products.limits")),
          h("p", { className: "muted" }, t("ui.products.limits_hint")),
        ),
        limits,
        address,
        extras,
        field(
          t("ui.products.upgrade"),
          text(d.upgrade_url ?? "", (v) => (d.upgrade_url = v), {
            type: "url",
            placeholder: "https://",
            maxLength: 2048,
          }),
          { name: "upgrade_url", hint: t("ui.products.upgrade_hint") },
        ),
        h(
          "div",
          { className: "row end" },
          button(t("ui.common.cancel"), () => list()),
          button(t("ui.common.save"), save, "primary"),
        ),
      ),
    );
    root.querySelector("h2")?.focus();
  }

  return list();
}
