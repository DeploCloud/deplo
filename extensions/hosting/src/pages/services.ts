import {
  badge,
  button,
  confirm,
  type Ctx,
  empty,
  field,
  h,
  notice,
  pager,
  select,
  skeleton,
  table,
  type Tone,
  when,
} from "../shared/kit";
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
  empty: string;
  /** Something other than the search narrows the list. */
  filtered?(): boolean;
}

/** A list with its search; the function it gives back shows it again where it was left. */
export function listing<R>(ctx: Ctx, l: Listing<R>) {
  const { t, root } = ctx;
  const search = h("input", { type: "search", maxLength: 200 });
  const box = h("div", { className: "cs-list" });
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
    box.replaceChildren(
      value.rows.length
        ? table(l.caption, l.columns, value.rows.map(l.row))
        : empty(narrowed ? t("ui.common.no_results") : l.empty),
      ...[pager(ctx, value, load)].filter((n) => n !== null),
    );
  };
  search.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(() => load(0), TYPING_MS);
  };
  return () => {
    if (!box.childElementCount) box.append(skeleton(ctx));
    root.replaceChildren(
      h(
        "div",
        { className: "cs-filters" },
        field(l.searchLabel, search),
        l.filter?.(() => load(0)),
      ),
      box,
    );
    return load(page);
  };
}

export const facts = (rows: [string, Node | string | null | false][]) =>
  h(
    "dl",
    { className: "cs-facts" },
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
    return notice(
      h(
        "div",
        null,
        h(
          "p",
          null,
          t(
            `ui.services.step.${STEP[s.step ?? ""] ?? (s.step ? "last" : "waiting")}`,
          ),
        ),
        s.deadline_at &&
          h(
            "p",
            { className: "muted" },
            t("ui.services.deadline", { date: when(ctx, s.deadline_at) }),
          ),
      ),
    );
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
): HTMLButtonElement[] {
  const { t } = ctx;
  const name = {
    service: s.product_name,
    order: s.order_id,
    customer: more.customer,
  };
  return opsOf(s).map((op) =>
    button(t(`ui.common.op.${op}`), async () => {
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
    }),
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
  const used = (limit: LimitName) => {
    if (!(limit in measured)) return "-";
    const n = measured[limit];
    if (n === null || n === undefined) return t("ui.common.not_measured");
    return limit === "disk_gb" ? size(n) : sold(limit, n);
  };
  const traffic = (mb: number | null | undefined) =>
    mb === null || mb === undefined ? t("ui.common.not_measured") : size(mb);
  const live = exists(s);
  const columns = ["resource", "sold", ...(live ? ["used"] : [])];
  return h(
    "section",
    { className: "card" },
    h("h3", { className: "cs-sub" }, t("ui.services.resources")),
    table(
      t("ui.services.resources"),
      columns.map((c) => t(`ui.services.col.${c}`)),
      LIMIT_NAMES.filter((l) => s[l] !== null || l in measured).map((l) => [
        t(`ui.common.limit.${l}`),
        s[l] === null ? t("ui.common.not_sold") : sold(l, s[l]),
        ...(live ? [used(l)] : []),
      ]),
    ),
    live &&
      facts([
        [t("ui.services.traffic"), traffic(now?.traffic_mb)],
        [
          t("ui.services.traffic_before"),
          traffic(usage?.previous_month.traffic_mb),
        ],
      ]),
  );
}

function mover(ctx: Ctx, d: ServiceDetail, reload: () => unknown) {
  const { t } = ctx;
  const { service: s, rooms } = d;
  const byHand = d.ips.filter((i) => i.given_by).map((i) => i.address);
  if (!d.may.manage || s.mode !== "app" || s.state !== "active" || s.job)
    return null;
  const title = h("h3", { className: "cs-sub" }, t("ui.services.move.title"));
  if (!rooms.length)
    return h(
      "section",
      { className: "card" },
      title,
      h("p", { className: "muted" }, t("ui.services.move.none")),
    );
  const to = select(
    rooms.map((r) => ({ value: r.id, label: r.name })),
    rooms[0].id,
  );
  return h(
    "section",
    { className: "card" },
    title,
    field(t("ui.services.move.to"), to),
    h(
      "div",
      { className: "row" },
      button(t("ui.services.move.action"), async () => {
        const server = rooms.find((r) => r.id === to.value)!;
        const yes = await confirm(ctx, {
          title: t("ui.services.move.confirm", {
            service: s.product_name,
            server: server.name,
          }),
          text: h(
            "div",
            null,
            h("p", null, t("ui.services.move.text")),
            byHand.length > 0 &&
              h(
                "p",
                null,
                t("ui.services.move.given", { ips: byHand.join(", ") }),
              ),
            s.domain &&
              h("p", null, t("ui.services.move.domain", { domain: s.domain })),
          ),
          action: t("ui.services.move.action"),
        });
        if (!yes) return;
        if (await ctx.call("services.move", { id: s.id, serverId: server.id }))
          await reload();
      }),
    ),
  );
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
    filter: (reload) =>
      field(
        t("ui.services.col.state"),
        select(
          [
            { value: "", label: t("ui.common.all") },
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
        ),
      ),
    filtered: () => !!state,
    caption: t("ui.services.title"),
    columns: ["service", "customer", "order", "state", "created"].map((c) =>
      t(`ui.services.col.${c}`),
    ),
    row: (s) => [
      opener(s.product_name, () => {
        turn++;
        return open(s.id);
      }),
      s.customer_name,
      s.order_id,
      stateBadge(ctx, s),
      when(ctx, s.created_at),
    ],
    empty: t("ui.services.empty"),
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
    return [
      h("div", { className: "row" }, button(t("ui.common.back"), back)),
      h(
        "section",
        { className: "card" },
        h(
          "div",
          { className: "row" },
          h("h2", null, s.product_name),
          stateBadge(ctx, s),
        ),
        standing(ctx, s),
        d.pending.length > 0 &&
          notice(
            t("ui.services.pending", { names: d.pending.join(", ") }),
            "bad",
          ),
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
          [t("ui.services.col.order"), s.order_id],
          [t("ui.services.kind"), t(`ui.common.mode.${s.mode}`)],
          [t("ui.services.app"), s.app_name],
          [t("ui.services.address"), addressOf(s)],
          [t("ui.services.domain"), s.domain],
          [t("ui.services.server"), d.server],
          [t("ui.services.col.created"), when(ctx, s.created_at)],
          [t("ui.services.ready"), s.ready_at && when(ctx, s.ready_at)],
        ]),
        d.may.manage &&
          h(
            "div",
            { className: "row cs-actions" },
            s.state === "failed" &&
              button(
                t("ui.common.retry"),
                async () => {
                  if (await ctx.call("services.retry", { id: s.id }))
                    await again();
                },
                "primary",
              ),
            ...operations(
              ctx,
              s,
              { customer: customer?.name ?? "", graceDays: d.graceDays },
              async (op) => {
                if (
                  await ctx.call("services.lifecycle", { serviceId: s.id, op })
                )
                  await again();
              },
            ),
          ),
      ),
      resources(ctx, d),
      d.ips.length
        ? h(
            "section",
            { className: "card" },
            h("h3", { className: "cs-sub" }, t("ui.ips.title")),
            ...d.ips.map((ip) =>
              h(
                "div",
                { className: "row" },
                h("span", { className: "mono" }, ip.address),
                badge(t(`ui.common.ip.${ip.kind}`)),
                ip.main && d.ips.length > 1 && badge(t("ui.services.ip_main")),
              ),
            ),
          )
        : null,
      mover(ctx, d, again),
    ];
  }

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
  root.append(skeleton(ctx));
  return open(ui.query.service);
}

/** A name that opens what it names. */
export const opener = (name: string, open: () => unknown) => {
  const node = button(name, open);
  node.classList.add("cs-link");
  return node;
};
