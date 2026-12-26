import { landing, type Look, standingArt } from "../shared/art";
import { cardBones, tableBones } from "../shared/bones";
import { icon } from "../shared/flat";
import {
  badge,
  button,
  confirm,
  type Ctx,
  empty,
  field,
  gauge,
  h,
  head,
  meter,
  notice,
  pager,
  part,
  route,
  select,
  split,
  table,
  tip,
  type Tone,
  when,
} from "../shared/kit";
import type { SketchName } from "../shared/sketches";
import {
  LIMIT_NAMES,
  type LifecycleOp,
  type LimitName,
  type Page,
  type Result,
  type State,
} from "../shared/types";
import {
  opsOf,
  type ServiceDetail,
  type ServiceShown,
} from "../staff/services";

const DAY_MS = 24 * 3600_000;
const POLL_MS = 10_000;
const TYPING_MS = 300;

const STATES: State[] = [
  "provisioning",
  "active",
  "suspended",
  "closing",
  "failed",
  "deleted",
];
const TONE: Partial<Record<State, Tone>> = {
  active: "good",
  suspended: "warn",
  closing: "warn",
  failed: "bad",
};

/** Replaces the view, and tells a screen reader where it is now. */
export function show(root: HTMLElement, ...nodes: (Node | null)[]) {
  root.replaceChildren(...nodes.filter((n) => n !== null));
  const title = root.querySelector("h2");
  if (!title) return;
  title.tabIndex = -1;
  title.focus();
}

const named = (n: Element) => n.ariaLabel ?? n.textContent;
/** The view as it is now, for who is already on it: nothing moves when it says the same, and the focus stays where it was. */
function redraw(root: HTMLElement, nodes: (Node | null)[]) {
  const next = h("div", null, ...nodes);
  if (next.textContent === root.textContent) return;
  const held = root.contains(document.activeElement)
    ? document.activeElement
    : null;
  root.replaceChildren(...next.childNodes);
  const title = root.querySelector("h2");
  if (title) title.tabIndex = -1;
  if (!held) return;
  const same = [
    ...root.querySelectorAll<HTMLElement>("h2,button,select,[tabindex]"),
  ].find((n) => n.tagName === held.tagName && named(n) === named(held));
  (same ?? title)?.focus({ preventScroll: true });
}

export interface Listing<R> {
  read(search: string, page: number): Promise<{ value: Page<R> } | null>;
  searchLabel: string;
  /** What stands beside the search and reads the list again. */
  filter?(reload: () => void): HTMLElement;
  caption: string;
  columns: string[];
  row(row: R): (Node | string | null)[];
  art: SketchName;
  empty: string;
  /** What will bring the first one. */
  soon: string;
  /** Something other than the search narrows the list. */
  filtered?(): boolean;
}

/** A list with its search; the function it gives back shows it again where it was left. */
export function listing<R>(ctx: Ctx, l: Listing<R>) {
  const { t, root } = ctx;
  const search = h("input", {
    type: "search",
    maxLength: 200,
    placeholder: l.searchLabel,
    ariaLabel: l.searchLabel,
  });
  const box = h("div", { className: "stack" });
  const filters = h(
    "div",
    { className: "filters" },
    search,
    l.filter?.(() => load(0)),
  );
  let page = 0;
  let turn = 0;
  let typing: ReturnType<typeof setTimeout>;

  const load = async (to: number) => {
    const mine = ++turn;
    const got = await l.read(search.value, to);
    if (mine !== turn) return;
    if (!got) {
      // Results already on screen stay; the refusal is above them.
      if (box.querySelector(".skeleton"))
        box.replaceChildren(button(t("ui.common.retry"), () => load(to)));
      return;
    }
    const { value } = got;
    page = value.page;
    const narrowed = search.value.trim() || l.filtered?.();
    // There is nothing to look for in a place that never had anything.
    filters.hidden = !value.rows.length && !narrowed && !page;
    box.replaceChildren(
      value.rows.length
        ? table(l.caption, l.columns, value.rows.map(l.row))
        : narrowed
          ? empty("match", t("ui.common.no_results"))
          : empty(l.art, l.empty, l.soon),
      ...[pager(ctx, value, load)].filter((n) => n !== null),
    );
  };
  search.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(() => load(0), TYPING_MS);
  };
  return () => {
    if (!box.childElementCount) box.append(tableBones(ctx, l.columns));
    ctx.actions.replaceChildren();
    root.replaceChildren(filters, box);
    return load(page);
  };
}

export const facts = (rows: [string, Node | string | null | false][]) =>
  h(
    "dl",
    { className: "facts" },
    ...rows
      .filter(([, value]) => value)
      .map(([name, value]) =>
        h("div", null, h("dt", null, name), h("dd", null, value)),
      ),
  );

export const stateBadge = (
  { t }: Ctx,
  { state, job }: Pick<ServiceShown, "state" | "job">,
) =>
  // It is stopped while it moves: "Active" would say the opposite.
  job === "move"
    ? badge(t("ui.services.state.moving"), "warn")
    : badge(t(`ui.common.state.${state}`), TONE[state]);

const day = ({ ui }: Ctx, at: number) =>
  new Date(at).toLocaleDateString(ui.lang, { dateStyle: "medium" });

// What each step of a creation is, in words; a step with no words of its own is "almost ready".
const STEP: Record<string, string> = {
  user: "account",
  team: "space",
  quota: "space",
  team_ips: "address",
  app_ip: "address",
  app: "install",
  limits: "install",
  domain: "domain",
  deploy: "start",
  wait: "start",
};

const ORDER = ["account", "space", "address", "install", "domain", "start"];
const stepOf = ({ step }: ServiceShown) =>
  `ui.services.step.${STEP[step ?? ""] ?? (step ? "last" : "waiting")}`;

/** A creation as it goes, one step after the other. */
function coming(ctx: Ctx, s: ServiceShown) {
  const { t } = ctx;
  const steps = ORDER.filter((step) => step !== "domain" || s.domain);
  const at = s.step ? steps.indexOf(STEP[s.step] ?? "") : 0;
  return h(
    "section",
    { role: "status" },
    route(
      steps.map((step, i) => ({
        label: t(`ui.services.step.${step}`),
        done: at < 0 || i < at,
      })),
      at < 0 ? steps.length - 1 : at,
      [
        h("h3", null, t(stepOf(s))),
        s.deadline_at &&
          h(
            "p",
            { className: "muted" },
            t("ui.services.deadline", { date: when(ctx, s.deadline_at) }),
          ),
      ],
    ),
  );
}

/** How a service looks in a drawing. */
export const lookOf = ({ state }: Pick<ServiceShown, "state">): Look =>
  state === "active"
    ? "active"
    : state === "provisioning"
      ? "coming"
      : state === "suspended" || state === "closing"
        ? "stopped"
        : "failed";

/** It is there: it has an address, and something to measure. */
const exists = ({ state }: ServiceShown) =>
  state === "active" || state === "suspended" || state === "closing";
/** Where the service answers; nothing once it is gone. */
export const addressOf = (s: ServiceShown) => (exists(s) ? s.url : null);

const inProgress = ({ state, job }: ServiceShown) =>
  state === "provisioning" || job !== null;

/** Of a service that is up: nothing goes on until staff do something. */
const FOR_STAFF = ["app_in_another_team", "address_missing"];

/** What is going on, when the state alone does not say it: a creation, a closure, a failure. */
export function standing(ctx: Ctx, s: ServiceShown): HTMLElement | null {
  const { t } = ctx;
  if (s.job === "cleanup") return notice(t("ui.services.cleanup"), "warn");
  if (s.state === "provisioning")
    return h("p", { className: "muted small" }, t(stepOf(s)));
  if (exists(s) && FOR_STAFF.includes(s.error_code ?? ""))
    return notice(t(`ui.error.${s.error_code}`), "bad");
  if (s.job === "move") return notice(t("ui.services.moving"));
  if (s.job === "plan") return notice(t("ui.services.changing"));
  if (s.state === "failed") {
    const key = `ui.error.${s.error_code}`;
    const known = t(key);
    // These say nothing of the reason, which is only in the words of the refusal.
    const vague =
      known === key ||
      ["invalid_request", "invalid_value", "unavailable"].includes(
        s.error_code ?? "",
      );
    return notice(
      h(
        "div",
        null,
        h("p", null, known === key ? t("ui.services.failed.unknown") : known),
        h("p", null, t(`ui.services.failed.${s.error_owner ?? "deplo"}`)),
        vague &&
          s.error_message &&
          h(
            "p",
            { className: "muted" },
            t("ui.services.failed.detail", { text: s.error_message }),
          ),
      ),
      "bad",
    );
  }
  if (s.state === "suspended")
    return notice(
      t("ui.services.suspended", { date: when(ctx, s.suspended_at) }),
      "warn",
    );
  if (s.state === "closing")
    return notice(
      t("ui.services.closing", {
        date: s.delete_after
          ? day(ctx, Date.parse(s.delete_after))
          : t("ui.common.never"),
      }),
      "warn",
    );
  if (s.state === "deleted")
    return notice(t("ui.services.deleted", { date: when(ctx, s.deleted_at) }));
  return null;
}

/** The buttons its state allows; what stops the service asks first. */
export function operations(
  ctx: Ctx,
  s: ServiceShown,
  more: { customer: string; graceDays: number },
  run: (op: LifecycleOp) => unknown,
  look: "" | "ghost" = "",
): HTMLButtonElement[] {
  const { t } = ctx;
  const name = {
    service: s.product_name,
    order: s.order_id,
    customer: more.customer,
  };
  const ask = async (op: LifecycleOp) => {
    if (op === "suspend" || op === "close") {
      const date = day(ctx, Date.now() + more.graceDays * DAY_MS);
      const yes = await confirm(ctx, {
        title: t(`ui.services.confirm.${op}.title`, name),
        text: t(
          s.state === "failed"
            ? "ui.services.confirm.close.failed"
            : op === "close" && !more.graceDays
              ? "ui.services.confirm.close.now"
              : `ui.services.confirm.${op}.text`,
          { ...name, date },
        ),
        action: t(
          op === "close"
            ? "ui.services.confirm.close.action"
            : "ui.common.op.suspend",
        ),
        danger: true,
      });
      if (!yes) return;
    }
    await run(op);
  };
  return opsOf(s).map((op) =>
    button(t(`ui.common.op.${op}`), () => ask(op), look),
  );
}

/** Numbers with their unit, as the person's language writes them. */
function amounts(lang: string) {
  const number = (n: number, unit?: string) =>
    new Intl.NumberFormat(lang, {
      maximumFractionDigits: n < 10 ? 2 : 1,
      ...(unit ? { style: "unit", unit, unitDisplay: "short" } : {}),
    }).format(n);
  const size = (mb: number) =>
    mb < 1024 ? number(mb, "megabyte") : number(mb / 1024, "gigabyte");
  const sold = (limit: LimitName, n: number) =>
    limit === "cpu_millis"
      ? `${number(n / 1000)} vCPU`
      : limit === "memory_mb"
        ? size(n)
        : limit === "disk_gb" || limit === "backup_gb"
          ? number(n, "gigabyte")
          : limit === "bandwidth_mbit"
            ? `${number(n)} Mbit/s`
            : number(n);
  return { size, sold };
}

function resources(ctx: Ctx, { service: s, usage }: ServiceDetail) {
  const { t, ui } = ctx;
  const { size, sold } = amounts(ui.lang);
  const now = usage?.current_month;
  const measured: Partial<Record<LimitName, number | null | undefined>> = {
    cpu_millis: now?.cpu_millis,
    memory_mb: now?.memory_mb,
    disk_gb: now?.disk_mb,
  };
  const traffic = (mb: number | null | undefined) =>
    mb === null || mb === undefined ? t("ui.common.not_measured") : size(mb);
  const live = exists(s);
  const line = (l: LimitName) => {
    const most = s[l] === null ? t("ui.common.not_sold") : sold(l, s[l]);
    const n = live ? measured[l] : null;
    if (!live || !(l in measured))
      return gauge(t(`ui.common.limit.${l}`), most);
    if (n === null || n === undefined)
      return gauge(
        t(`ui.common.limit.${l}`),
        most,
        t("ui.common.not_measured"),
      );
    // The disk is sold in GB and measured in MB.
    const whole = (s[l] ?? 0) * (l === "disk_gb" ? 1024 : 1);
    return gauge(
      t(`ui.common.limit.${l}`),
      t("ui.services.used_of", {
        used: l === "disk_gb" ? size(n) : sold(l, n),
        sold: most,
      }),
      whole
        ? meter(n, whole, n >= whole ? "bad" : n >= whole * 0.85 ? "warn" : "")
        : null,
    );
  };
  return part(
    t("ui.services.resources"),
    h(
      "div",
      { className: "gauges" },
      ...LIMIT_NAMES.filter((l) => s[l] !== null || l in measured).map(line),
      live && gauge(t("ui.services.traffic"), traffic(now?.traffic_mb)),
      live &&
        gauge(
          t("ui.services.traffic_before"),
          traffic(usage?.previous_month.traffic_mb),
        ),
    ),
  );
}

/** The button that takes it to another server: the question names where, and what is lost on the way. */
function mover(ctx: Ctx, d: ServiceDetail, reload: () => unknown) {
  const { t } = ctx;
  const { service: s, rooms } = d;
  const byHand = d.ips.filter((i) => i.given_by).map((i) => i.address);
  if (!d.may.manage || s.mode !== "app" || s.state !== "active" || s.job)
    return [];
  const move = button(t("ui.services.move.action"), async () => {
    const to = select(
      rooms.map((r) => ({ value: r.id, label: r.name })),
      rooms[0].id,
    );
    const yes = await confirm(ctx, {
      title: t("ui.services.move.confirm", { service: s.product_name }),
      text: h(
        "div",
        { className: "stack" },
        field(t("ui.services.move.to"), to),
        h("p", null, t("ui.services.move.text")),
        byHand.length > 0 &&
          notice(
            t("ui.services.move.given", { ips: byHand.join(", ") }),
            "warn",
          ),
        s.domain &&
          notice(t("ui.services.move.domain", { domain: s.domain }), "warn"),
      ),
      action: t("ui.services.move.action"),
    });
    if (
      yes &&
      (await ctx.call("services.move", { id: s.id, serverId: to.value }))
    )
      await reload();
  });
  move.disabled = !rooms.length;
  return [
    !rooms.length &&
      tip("no-room", t("ui.services.move.none"), t("ui.common.info")),
    move,
  ];
}

export function render(ctx: Ctx) {
  const { ui, root, t } = ctx;
  let state = STATES.find((s) => s === ui.query.state);
  let opened = 0;
  // Counts the times the person went to another view: an answer asked from one before draws nothing.
  let turn = 0;

  const list = listing(ctx, {
    read: (search, page) => ctx.call("services.list", { search, state, page }),
    searchLabel: t("ui.services.search"),
    filter: (reload) => {
      const node = select(
        [
          { value: "", label: t("ui.services.any_state") },
          ...STATES.map((s) => ({
            value: s as string,
            label: t(`ui.common.state.${s}`),
          })),
        ],
        state ?? "",
        (value) => {
          state = STATES.find((s) => s === value);
          reload();
        },
      );
      node.ariaLabel = t("ui.services.col.state");
      return node;
    },
    filtered: () => !!state,
    caption: t("ui.services.title"),
    columns: ["service", "customer", "state", "created"].map((c) =>
      t(`ui.services.col.${c}`),
    ),
    row: (s) => [
      h(
        "div",
        { className: "who" },
        tileOf(s),
        h(
          "div",
          null,
          opener(s.product_name, () => {
            turn++;
            return open(s.id);
          }),
          h("div", { className: "muted small" }, orderOf(ctx, s)),
        ),
      ),
      s.customer_name,
      stateBadge(ctx, s),
      when(ctx, s.created_at),
    ],
    art: "services",
    empty: t("ui.services.empty"),
    soon: t("ui.services.soon"),
  });
  const back = () => {
    opened++;
    turn++;
    return list();
  };

  async function open(id: string): Promise<void> {
    const mine = turn;
    const got = await ctx.call("services.read", { id });
    if (mine !== turn) return;
    if (got) draw(got.value);
    // Reading the list at once would take the reason off the page.
    else if (root.querySelector(".skeleton"))
      root.replaceChildren(
        h("div", { className: "row" }, button(t("ui.common.back"), back)),
      );
  }

  function draw(d: ServiceDetail, quiet = false) {
    const mine = ++opened;
    ctx.actions.replaceChildren();
    if (quiet) redraw(root, view(d));
    else show(root, ...view(d));
    if (inProgress(d.service)) setTimeout(() => refresh(d, mine), POLL_MS);
  }

  function view(d: ServiceDetail): (Node | null)[] {
    const { service: s, customer } = d;
    const mine = turn;
    const again = async () => {
      if (mine === turn) await open(s.id);
    };
    const run = async (op: LifecycleOp) => {
      if (await ctx.call("services.lifecycle", { serviceId: s.id, op }))
        await again();
    };
    return [
      head(ctx, s.product_name, {
        back,
        beside: [stateBadge(ctx, s)],
        sub: orderOf(ctx, s),
        actions: d.may.manage
          ? [
              ...mover(ctx, d, again),
              ...operations(
                ctx,
                s,
                { customer: customer?.name ?? "", graceDays: d.graceDays },
                run,
              ),
              s.state === "failed" &&
                button(
                  t("ui.common.retry"),
                  async () => {
                    if (await ctx.call("services.retry", { id: s.id }))
                      await again();
                  },
                  "primary",
                ),
            ]
          : [],
      }),
      split(
        [
          s.state === "provisioning" && s.job !== "cleanup"
            ? coming(ctx, s)
            : standing(ctx, s),
          d.pending.length > 0 &&
            notice(
              t("ui.services.pending", { names: d.pending.join(", ") }),
              "bad",
            ),
          resources(ctx, d),
        ],
        [
          s.state === "provisioning"
            ? landing()
            : standingArt(lookOf(s), s.mode === "managed"),
          facts([
            [
              t("ui.services.col.customer"),
              customer &&
                (d.may.customers
                  ? opener(customer.name, () =>
                      ui.open(
                        `/extensions/hosting/customers?customer=${encodeURIComponent(customer.id)}`,
                      ),
                    )
                  : customer.name),
            ],
            [t("ui.services.kind"), t(`ui.common.mode.${s.mode}`)],
            [t("ui.services.app"), s.app_name],
            [t("ui.services.address"), addressOf(s)],
            [t("ui.services.domain"), s.domain],
            [t("ui.services.server"), d.server],
            [t("ui.services.col.created"), when(ctx, s.created_at)],
            [t("ui.services.ready"), s.ready_at && when(ctx, s.ready_at)],
            [t("ui.ips.title"), d.ips.length > 0 && addresses(d)],
          ]),
        ],
      ),
    ];
  }

  const addresses = ({ ips }: ServiceDetail) =>
    h(
      "ul",
      { className: "stack tight plain" },
      ...ips.map((ip) =>
        h(
          "li",
          null,
          h("span", { className: "mono" }, ip.address),
          " ",
          h(
            "span",
            { className: "muted" },
            [
              t(`ui.common.ip.${ip.kind}`),
              ip.main && ips.length > 1 && t("ui.services.ip_main"),
            ]
              .filter(Boolean)
              .join(", "),
          ),
        ),
      ),
    );

  /** Follows a creation or a move on its own; quiet, and never under an open question. */
  async function refresh(d: ServiceDetail, mine: number) {
    if (mine !== opened) return;
    const { id } = d.service;
    const got =
      document.hidden || document.querySelector("dialog[open]")
        ? null
        : await ui
            .call<Result<ServiceDetail>>("services.read", { id })
            .catch(() => null);
    if (mine !== opened || document.querySelector("dialog[open]"))
      return void setTimeout(() => refresh(d, mine), POLL_MS);
    if (got?.ok) return draw(got.value, true);
    setTimeout(() => refresh(d, mine), POLL_MS);
  }

  if (!ui.query.service) return list();
  root.append(cardBones(ctx));
  return open(ui.query.service);
}

/** A name that opens what it names. */
export const opener = (name: string, open: () => unknown) => {
  const node = button(name, open);
  node.className = "link";
  return node;
};

export const tileOf = ({ mode }: Pick<ServiceShown, "mode">) =>
  h("span", { className: "tile" }, icon(mode === "managed" ? "layers" : "box"));

export const orderOf = ({ t }: Ctx, { order_id }: ServiceShown) =>
  `${t("ui.services.col.order")} ${order_id}`;
