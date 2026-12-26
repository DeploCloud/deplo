import type { InstanceTemplate } from "@deplocloud/sdk/manifest";
import { goods, productArt, type ProductStep } from "../shared/art";
import type { IconName } from "../shared/icons";
import { productBones, stepBones } from "../shared/bones";
import { icon } from "../shared/flat";
import {
  badge,
  button,
  choices,
  confirm,
  type Ctx,
  empty,
  field,
  h,
  head,
  initials,
  notice,
  part,
  saveBar,
  split,
  tabs,
  tip,
  toast,
  wizard,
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
/** The limits everybody asks for; the others are a fold away. */
const MAIN: LimitName[] = ["cpu_millis", "memory_mb", "disk_gb"];
const MARKS: Partial<Record<LimitName, IconName>> = {
  cpu_millis: "cpu",
  memory_mb: "memory-stick",
  disk_gb: "hard-drive",
  backup_gb: "archive",
  bandwidth_mbit: "network",
  apps: "box",
  databases: "database",
};
/** Sizes to start from: vCPU, memory and disk. The backups get as much as the disk. */
const SIZES = [
  [1000, 2048, 10],
  [2000, 4096, 40],
  [4000, 8192, 80],
] as const;
/** As many Apps as one looks through: past these the search is quicker. */
const MOST = 60;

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

const idOf = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);

type Limited = Pick<ProductRow, "name" | LimitName>;
const unlimited = (p: Limited) => LIMIT_NAMES.every((l) => p[l] === null);

const inputOf = ({ inputs, addons, ...product }: Draft) => ({
  ...product,
  ...(product.mode === "app" ? { apps: null, databases: null } : {}),
  inputs_json: JSON.stringify(inputs),
  addons_json: JSON.stringify(addons.filter((a) => inMode(product.mode, a))),
  upgrade_url: product.upgrade_url?.trim() || null,
});

/** How a product is drawn: its three main sizes beside the biggest one to start from. */
const drawn = (d: Draft) => ({
  managed: d.mode === "managed",
  dedicated: d.ip_kind === "dedicated",
  sizes: MAIN.map((l, i) =>
    d[l] === null ? 1 : Math.min(1, d[l] / SIZES[SIZES.length - 1][i]),
  ),
});

/** What was decided at a step, for the line it leaves behind. */
function saidOf(
  ctx: Ctx,
  d: Draft,
  step: ProductStep,
  app: string | undefined,
): string | null {
  const { t } = ctx;
  if (step === "sells") return t(`ui.common.mode.${d.mode}`);
  if (step === "app") return app ?? null;
  if (step === "size")
    return (
      MAIN.filter((l) => d[l] !== null)
        .map((l) => amount(ctx, l, d[l]!))
        .join(", ") || t("ui.common.not_sold")
    );
  if (step === "extras") return t(`ui.common.ip.${d.ip_kind}`);
  return null;
}

/** The fields of a product, a box for each thing one decides. */
function fieldsOf(
  ctx: Ctx,
  d: Draft,
  o: {
    old: ProductRow | null;
    templates: () => InstanceTemplate[] | null;
    again: () => Promise<unknown>;
    /** Something was picked: what is drawn around the fields may follow it. */
    picked: () => unknown;
  },
) {
  const { t } = ctx;
  const text = (
    value: string,
    set: (value: string) => void,
    props: object = {},
  ) => {
    const node = h("input", { value, ...props });
    node.oninput = () => set(node.value);
    return node;
  };
  const box = () => h("div", { className: "stack wide" });
  const [sells, app, size, extras, naming] = [
    box(),
    box(),
    box(),
    box(),
    box(),
  ];
  const template = () => o.templates()?.find((a) => a.slug === d.template_slug);
  const variant = () =>
    template()?.variants.find((v) => v.slug === d.variant_slug);
  const secret = (v: InstanceTemplate["variants"][number]) =>
    v.inputs.some((i) => i.secret);

  sells.append(
    choices<Mode>(
      t("ui.products.mode"),
      (["app", "managed"] as const).map((value) => ({
        value,
        label: t(`ui.common.mode.${value}`),
        text: t(`ui.products.mode_${value}`),
        mark: h(
          "span",
          { className: "tile" },
          icon(value === "app" ? "box" : "layers"),
        ),
      })),
      d.mode,
      (mode) => {
        d.mode = mode;
        draw();
        o.picked();
      },
      "mode",
    ),
  );

  function drawApp() {
    const apps = o.templates();
    if (!apps)
      return app.replaceChildren(
        notice(
          h(
            "div",
            { className: "row between" },
            t("ui.products.no_catalog"),
            button(t("ui.common.retry"), async () => {
              await o.again();
              if (o.templates()) drawApp();
            }),
          ),
          "warn",
        ),
      );
    const list = h("div", { className: "scroll" });
    const search = h("input", {
      type: "search",
      placeholder: t("ui.common.search"),
      ariaLabel: `${t("ui.common.search")}: ${t("ui.products.app")}`,
    });
    const sorted = [...apps].sort(
      (a, b) => +a.variants.every(secret) - +b.variants.every(secret),
    );
    const look = () => {
      const has = search.value.trim().toLowerCase();
      const found = sorted.filter(
        (a) => a.slug === d.template_slug || a.name.toLowerCase().includes(has),
      );
      list.replaceChildren(
        choices(
          t("ui.products.app"),
          found.slice(0, MOST).map((a) => {
            const never = a.variants.every(secret);
            return {
              value: a.slug,
              label: a.name,
              text: never ? t("ui.products.asks_secret") : "",
              mark: initials(a.name),
              disabled: never,
            };
          }),
          d.template_slug,
          (slug) => {
            d.template_slug = slug;
            const sold = template()?.variants.filter((v) => !secret(v));
            d.variant_slug = sold?.length === 1 ? sold[0].slug : null;
            drawVariant();
            drawAddress();
            o.picked();
          },
          "template_slug",
        ),
      );
    };
    search.oninput = look;
    look();
    app.replaceChildren(
      h(
        "div",
        { className: "row nowrap" },
        search,
        tip("why-secret", t("ui.products.secret_why"), t("ui.common.info")),
      ),
      list,
      more,
    );
    drawVariant();
  }

  /** What the App of the catalog still asks: which one of it, and the values it needs. */
  const more = h("div", { className: "stack wide" });
  function drawVariant() {
    const chosen = template();
    const parts: Node[] = [];
    if (d.template_slug && !chosen)
      parts.push(
        notice(t("ui.products.gone", { app: d.template_slug }), "warn"),
      );
    if (chosen && (chosen.variants.length > 1 || !variant()))
      parts.push(
        h("h3", null, t("ui.products.variant")),
        choices(
          t("ui.products.variant"),
          chosen.variants.map((v) => ({
            value: v.slug,
            label: v.name,
            text: secret(v) ? t("ui.products.asks_secret") : "",
            disabled: secret(v),
          })),
          d.variant_slug,
          (slug) => {
            d.variant_slug = slug;
            drawVariant();
            drawAddress();
            o.picked();
          },
          "variant_slug",
        ),
      );
    for (const i of variant()?.inputs ?? [])
      parts.push(
        field(
          i.label || i.env,
          text(d.inputs[i.env] ?? "", (v) => (d.inputs[i.env] = v)),
          { name: `inputs.${i.env}`, hint: i.help },
        ),
      );
    more.hidden = !parts.length;
    more.replaceChildren(...parts);
  }

  function limit(l: LimitName) {
    const [min, max] = rangeOf(d.mode, l);
    const node = h("input", {
      type: "number",
      step: SCALE[l] ? "any" : "1",
      min: String(shown(l, min)),
      max: String(shown(l, max)),
      value: d[l] === null ? "" : String(shown(l, d[l])),
      placeholder: "∞",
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
      if (MAIN.includes(l)) presets.replaceWith((presets = sizes()));
    };
    if (MAIN.includes(l)) node.onchange = () => o.picked();
    const label = t(`ui.common.limit.${l}`);
    const unit = UNITS[l] && t(UNITS[l]);
    return field(unit && unit !== label ? `${label} (${unit})` : label, node, {
      name: l,
    });
  }

  let presets = sizes();
  function sizes() {
    const is = SIZES.findIndex(
      ([cpu, memory, disk]) =>
        d.cpu_millis === cpu && d.memory_mb === memory && d.disk_gb === disk,
    );
    return h(
      "div",
      { className: "three" },
      choices(
        t("ui.products.limits"),
        SIZES.map(([cpu, memory, disk], i) => ({
          value: String(i),
          label: amount(ctx, "cpu_millis", cpu),
          text: `${amount(ctx, "memory_mb", memory)} · ${amount(ctx, "disk_gb", disk)}`,
        })),
        is < 0 ? null : String(is),
        (i) => {
          const [cpu, memory, disk] = SIZES[Number(i)];
          d.cpu_millis = cpu;
          d.memory_mb = memory;
          d.disk_gb = d.backup_gb = disk;
          drawSize();
          o.picked();
        },
        "size",
      ),
    );
  }

  function drawSize() {
    const rest = LIMIT_NAMES.filter(
      (l) => !MAIN.includes(l) && inMode(d.mode, l),
    );
    size.replaceChildren(
      (presets = sizes()),
      h("div", { className: "columns three" }, ...MAIN.map(limit)),
      h(
        "details",
        null,
        h("summary", null, t("ui.products.more_limits")),
        h("div", { className: "columns" }, ...rest.map(limit)),
      ),
      h("p", { className: "muted small" }, t("ui.products.limits_hint")),
    );
  }

  const address = h("div", { className: "stack" });
  function drawAddress() {
    const ports = d.mode === "app" && !!variant()?.publishesPorts;
    if (ports) d.ip_kind = "dedicated";
    const count = h("input", {
      type: "number",
      min: "1",
      max: String(MAX_IPS),
      value: String(d.ip_count),
    });
    count.oninput = () => (d.ip_count = Number(count.value));
    address.replaceChildren(
      h("h3", null, t("ui.products.address")),
      choices<IpKind>(
        t("ui.products.address"),
        (["shared", "dedicated"] as const).map((value) => ({
          value,
          label: t(`ui.common.ip.${value}`),
          text: t(`ui.products.address_${value}`),
          disabled: ports && value === "shared",
        })),
        d.ip_kind,
        (kind) => {
          d.ip_kind = kind;
          drawAddress();
          o.picked();
        },
        "ip_kind",
      ),
      ...(ports
        ? [h("p", { className: "muted small" }, t("ui.products.ports"))]
        : []),
      ...(d.ip_kind === "dedicated"
        ? [field(t("ui.products.count"), count, { name: "ip_count" })]
        : []),
    );
  }

  const adds = h("div", { className: "stack", "data-field": "addons_json" });
  extras.append(address, adds);
  const drawExtras = () =>
    adds.replaceChildren(
      h(
        "div",
        { className: "label" },
        h("h3", null, t("ui.products.extras")),
        tip("extras-hint", t("ui.products.extras_hint"), t("ui.common.info")),
      ),
      h(
        "div",
        { className: "chips" },
        ...ADDON_NAMES.filter((a) => inMode(d.mode, a)).map((a) => {
          const box = h("input", {
            type: "checkbox",
            checked: d.addons.includes(a),
          });
          box.onchange = () =>
            (d.addons = box.checked
              ? [...d.addons, a]
              : d.addons.filter((x) => x !== a));
          return h(
            "label",
            { className: "chip" },
            box,
            t(`ui.common.limit.${a}`),
          );
        }),
      ),
    );

  const id = text(d.id, (v) => (d.id = v.trim()), {
    maxLength: 64,
    readOnly: !!o.old,
    className: "mono",
    spellcheck: false,
    autocapitalize: "none",
  });
  const name = text(
    d.name,
    (v) => {
      // The id follows the name until somebody writes one.
      if (!o.old && d.id === idOf(d.name)) id.value = d.id = idOf(v);
      d.name = v;
    },
    { maxLength: 100 },
  );
  naming.append(
    h(
      "div",
      { className: "columns" },
      field(t("ui.products.name"), name, { name: "name" }),
      field(t("ui.products.id"), id, {
        name: "id",
        hint: t(o.old ? "ui.products.id_fixed" : "ui.products.id_hint"),
      }),
    ),
    field(
      t("ui.products.upgrade"),
      text(d.upgrade_url ?? "", (v) => (d.upgrade_url = v), {
        type: "url",
        placeholder: "https://",
        maxLength: 2048,
      }),
      { name: "upgrade_url", hint: t("ui.products.upgrade_hint") },
    ),
  );

  function draw() {
    drawApp();
    drawSize();
    drawAddress();
    drawExtras();
  }
  draw();
  return {
    sells,
    app,
    size,
    extras,
    name: naming,
    /** Of the catalog. */
    called: () => template()?.name,
    /** What the App is called, until somebody names the product. */
    propose() {
      const called = template()?.name;
      if (d.name || d.mode !== "app" || !called) return;
      name.value = d.name = called;
      id.value = d.id = idOf(called);
    },
  } satisfies Record<ProductStep, HTMLElement> & Record<string, unknown>;
}

export function render(ctx: Ctx) {
  const { root, actions, t, call } = ctx;
  let templates: InstanceTemplate[] | null = null;
  // Counts the forms opened: a list that comes late never takes one off the page.
  let forms = 0;
  const loadTemplates = async () =>
    (templates ??= (await call("products.templates", {}))?.value ?? null);

  async function list(): Promise<void> {
    actions.replaceChildren();
    root.replaceChildren(productBones(ctx));
    const got = await call("products.list", {});
    if (!got)
      return root.replaceChildren(button(t("ui.common.retry"), () => list()));
    const add = button(t("ui.products.new"), create, "primary", "plus");
    if (got.value.length) {
      actions.replaceChildren(add);
      root.replaceChildren(
        h(
          "div",
          { className: "lines wide" },
          ...got.value.map((p) => line(p, got.value)),
        ),
      );
    } else
      root.replaceChildren(
        empty(
          "products",
          t("ui.products.empty"),
          t("ui.products.empty_text"),
          add,
        ),
      );
  }

  const line = (p: ProductRow, all: ProductRow[]) => {
    // Each beside the biggest of them; what has no limit is as big as that.
    const sizes = MAIN.map((l) =>
      p[l] === null ? 1 : p[l] / Math.max(...all.map((x) => x[l] ?? 0)),
    );
    return h(
      "section",
      { className: "product" },
      goods(p.mode === "managed", sizes, !!p.active),
      h(
        "div",
        { className: "stack" },
        h(
          "div",
          null,
          h(
            "div",
            { className: "row" },
            h("h2", null, p.name),
            p.active
              ? badge(t("ui.products.on"), "good")
              : badge(t("ui.products.off")),
          ),
          h("p", { className: "muted mono" }, p.id),
        ),
        h(
          "ul",
          { className: "specs" },
          ...LIMIT_NAMES.filter((l) => p[l] !== null).map((l) =>
            h(
              "li",
              { title: t(`ui.common.limit.${l}`) },
              icon(MARKS[l] ?? "settings", 14),
              h(
                "span",
                { className: "hidden" },
                `${t(`ui.common.limit.${l}`)}: `,
              ),
              amount(ctx, l, p[l]!),
            ),
          ),
          unlimited(p) && h("li", null, t("ui.common.not_sold")),
          p.ip_kind === "dedicated" &&
            h(
              "li",
              null,
              icon("globe", 14),
              `${t("ui.common.ip.dedicated")}: ${p.ip_count}`,
            ),
        ),
      ),
      h(
        "div",
        { className: "row" },
        p.active
          ? button(t("ui.products.stop"), () => stop(p), "ghost")
          : button(t("ui.products.start"), () => start(p)),
        button(t("ui.common.edit"), () => edit(p), "", "pencil"),
      ),
    );
  };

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

  /** A form begins: what the page had goes, and the catalog comes. */
  async function begin() {
    forms++;
    if (templates) return;
    actions.replaceChildren();
    root.replaceChildren(stepBones(ctx));
    // A package can be written all the same.
    await loadTemplates();
  }

  /** What was refused may be folded away, or on another tab. */
  function unfold() {
    const tab = root.querySelectorAll<HTMLElement>(".tab");
    [...root.querySelectorAll(".pane")].forEach((pane, i) => {
      if (pane.querySelector(".field-error")) tab[i].click();
    });
    for (const d of root.querySelectorAll("details"))
      if (d.querySelector(".field-error")) d.open = true;
    root.querySelector(".field-error")?.scrollIntoView({ block: "center" });
  }

  async function create() {
    await begin();
    actions.replaceChildren();
    const d: Draft = { ...NEW, inputs: {}, addons: [] };
    [d.cpu_millis, d.memory_mb, d.disk_gb] = SIZES[0];
    d.backup_gb = d.disk_gb;
    let at: ProductStep = "sells";
    const parts = fieldsOf(ctx, d, {
      old: null,
      templates: () => templates,
      again: loadTemplates,
      picked: () => picked(),
    });
    const names = () =>
      (["sells", "app", "size", "extras", "name"] as const).filter(
        (s) => s !== "app" || d.mode === "app",
      );
    // Drawn anew at each step: a button is enabled again when its own press ends.
    const forward = () =>
      button(
        t("ui.common.forward"),
        () => go(names()[names().indexOf(at) + 1]),
        "primary",
        "arrow-right",
      );
    let next = forward();

    async function save() {
      const saved = await call("products.save", {
        product: inputOf(d),
        create: true,
      });
      if (saved) {
        toast(t("ui.products.saved_off"));
        return list();
      }
      const wrong = names().find((s) => parts[s].querySelector(".field-error"));
      if (wrong) show(wrong);
      unfold();
    }

    const bodies = Object.entries(parts).flatMap(([name, node]) =>
      node instanceof HTMLElement ? [{ name, node }] : [],
    );
    /** Where one is, and the drawing of what was picked so far. */
    const around = (steps: ProductStep[], n: number) => ({
      art: productArt(steps[n], drawn(d)),
      name: t("ui.products.new"),
      steps: steps.map((s, i) => ({
        label: t(`ui.products.step.${s}.title`),
        done: i < n,
        open: i < n,
        said: i < n ? saidOf(ctx, d, s, parts.called()) : null,
      })),
      at: n,
      go: (i: number) => i < n && go(steps[i]),
      title: t(`ui.products.step.${steps[n]}.title`),
    });
    let view: HTMLElement | null = null;
    let shown = 0;
    function picked() {
      const steps = names();
      next.disabled = at === "app" && !d.variant_slug;
      const now = wizard({ ...around(steps, steps.indexOf(at)), on: [] });
      // Only what is around the fields: they stay as somebody is filling them.
      view?.querySelector(".scene")?.replaceWith(now.querySelector(".scene")!);
      // An App or a package: the ways on are not the same.
      if (!view || names().length === shown) return;
      show(at);
      parts.sells
        .querySelector<HTMLElement>(`[value="${d.mode}"]`)
        ?.focus({ preventScroll: true });
    }
    function show(step: ProductStep) {
      at = step;
      const steps = names();
      const n = steps.indexOf(step);
      shown = steps.length;
      if (step === "name") parts.propose();
      next = forward();
      next.disabled = step === "app" && !d.variant_slug;
      for (const b of bodies) b.node.hidden = b.name !== step;
      view = wizard({
        ...around(steps, n),
        text: t(`ui.products.step.${step}.text`),
        body: bodies.map((b) => b.node),
        back: button(
          t(n ? "ui.common.back" : "ui.common.cancel"),
          () => (n ? go(steps[n - 1]) : list()),
          "ghost",
        ),
        on: [
          step === "name" ? button(t("ui.common.save"), save, "primary") : next,
        ],
      });
      root.replaceChildren(view);
    }
    function go(step: ProductStep) {
      show(step);
      root.querySelector("h2")?.focus();
    }
    go("sells");
  }

  async function edit(old: ProductRow) {
    await begin();
    actions.replaceChildren();
    const d: Draft = {
      ...old,
      inputs: JSON.parse(old.inputs_json),
      addons: JSON.parse(old.addons_json),
    };
    let art = productArt("extras", drawn(d));
    const parts = fieldsOf(ctx, d, {
      old,
      templates: () => templates,
      again: loadTemplates,
      picked: () => {
        appPart.hidden = d.mode !== "app";
        const now = productArt("extras", drawn(d));
        art.replaceWith(now);
        art = now;
      },
    });
    const appPart = part(t("ui.products.step.app.title"), parts.app);
    appPart.hidden = d.mode !== "app";
    let kept = JSON.stringify(inputOf(d));

    async function save() {
      const product = inputOf(d);
      if (old.active && !unlimited(old) && !(await sureToSell(product)))
        return false;
      const mine = forms;
      const saved = await call("products.save", { product, create: false });
      if (!saved) {
        unfold();
        return false;
      }
      toast(
        t(saved.value.active ? "ui.common.saved" : "ui.products.saved_off"),
      );
      if (mine === forms) {
        old = saved.value;
        kept = JSON.stringify(product);
        const title = root.querySelector("h2");
        if (title) title.textContent = old.name;
      }
      return true;
    }
    const views = tabs(
      (["sells", "size", "extras", "name"] as const).map((step) => ({
        label: t(`ui.products.step.${step}.title`),
        node:
          step === "sells"
            ? h("div", { className: "stack wide" }, parts.sells, appPart)
            : parts[step],
      })),
    );
    const form = split([views], [art]);
    root.replaceChildren(
      head(ctx, old.name, {
        back: list,
        beside: [
          old.active
            ? badge(t("ui.products.on"), "good")
            : badge(t("ui.products.off")),
        ],
        sub: t("ui.products.sold_stay"),
      }),
      form,
      saveBar(
        ctx,
        form,
        save,
        () => edit(old),
        () => JSON.stringify(inputOf(d)) !== kept,
      ),
    );
    root.querySelector("h2")?.focus();
  }
  return list();
}
