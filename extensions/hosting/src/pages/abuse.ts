import type { AbuseRow } from "@deplocloud/sdk/manifest";
import {
  badge,
  button,
  type Ctx,
  field,
  h,
  notice,
  skeleton,
  table,
} from "../shared/kit";
import type { AbuseFound, Holder, Lines } from "../staff/abuse";

/** Lines shown before somebody asks for all of them. */
const FEW = 20;

const utc = (iso: string) =>
  `${new Date(iso).toISOString().slice(0, 19).replace("T", " ")} UTC`;
const endpoint = (ip: string, port: number) =>
  `${ip.includes(":") ? `[${ip}]` : ip}:${port}`;

type T = Ctx["t"];
const buyer = (t: T, { customer }: NonNullable<Lines["owner"]>) =>
  customer &&
  t("ui.abuse.customer", {
    number: customer.billing_id,
    billing: customer.billing ?? t("ui.abuse.billing_gone"),
  });
const bought = (t: T, { service }: NonNullable<Lines["owner"]>) =>
  service &&
  t("ui.ips.service", {
    product: service.product_name,
    order: service.order_id,
  });
/** What to call who it is when it is no customer of ours. */
const other = (t: T, w: Holder | Lines) =>
  "doubt" in w && w.doubt
    ? t("ui.abuse.unsure")
    : w.teamId === null
      ? t("ui.abuse.unknown")
      : t("ui.abuse.team", { team: w.teamName ?? w.teamId });
const appOf = (t: T, w: Holder | Lines) =>
  w.appId || w.appName
    ? t("ui.abuse.app", { app: w.appName ?? w.appId! })
    : null;
const doubtOf = (t: T, l: Lines) => l.doubt && t(`ui.abuse.doubt.${l.doubt}`);

/** What the search could not see: it goes with the result, on the page and in the file. */
function missing(t: T, f: AbuseFound): string[] {
  const out = [];
  if (f.unreachable.length)
    out.push(t("ui.abuse.unreachable", { servers: f.unreachable.join(", ") }));
  if (f.incomplete.length)
    out.push(t("ui.abuse.incomplete", { servers: f.incomplete.join(", ") }));
  if (f.more) out.push(t("ui.abuse.more"));
  if (!f.holdersKnown) out.push(t("ui.abuse.holders_cut"));
  return out;
}

/** The result as a file to send: every time in UTC, and the ids that tell two of the same name apart. */
export function proofOf(t: T, f: AbuseFound): string {
  // A path, a domain and a name are written by others: none of them may start a line of its own.
  const line = (...parts: (string | null | undefined | false)[]) =>
    parts
      .filter(Boolean)
      .join("  ")
      .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?");
  const who = (w: Holder | Lines) => {
    const customer = w.owner?.customer;
    const service = w.owner?.service;
    return [
      customer
        ? line(customer.name, `<${customer.email}>`, buyer(t, w.owner!))
        : line(other(t, w)),
      service && line("  ", bought(t, w.owner!), service.id),
      line("  ", appOf(t, w)),
      line("  ", w.teamId, w.appId),
    ].filter((l) => l && l.trim());
  };
  const row = (r: AbuseRow) =>
    r.kind === "connection"
      ? line(
          "  ",
          utc(r.at),
          r.protocol,
          `${endpoint(r.sourceIp, r.sourcePort)} -> ${endpoint(r.destinationIp, r.destinationPort)}`,
          t("ui.abuse.through", { ip: r.egressIp }),
        )
      : line(
          "  ",
          utc(r.at),
          r.clientIp,
          r.method,
          `${r.host}${r.path}`,
          String(r.status),
        );
  const block = (title: string, lines: (string | null | undefined)[]) => [
    "",
    title,
    "-".repeat(title.length),
    ...lines.filter((l) => typeof l === "string"),
  ];
  const visitsOnly = f.host !== null && f.port === null;
  const gaps = missing(t, f);
  return [
    `${t("ui.abuse.title")}: ${f.ip}`,
    "",
    line(`${t("ui.abuse.when")}:`, utc(f.at)),
    line(`${t("ui.abuse.searched")}:`, utc(f.from), "-", utc(f.to)),
    f.port !== null && line(`${t("ui.abuse.port")}:`, String(f.port)),
    f.host !== null && line(`${t("ui.abuse.host")}:`, f.host),
    line(`${t("ui.abuse.made")}:`, utc(f.searchedAt)),
    ...(visitsOnly
      ? []
      : block(
          t("ui.abuse.holders"),
          f.holders.length
            ? f.holders.flatMap((x) => [
                ...who(x),
                line(
                  "  ",
                  `${t("ui.ips.col.from")}: ${utc(x.from)}`,
                  `${t("ui.ips.col.to")}: ${x.to ? utc(x.to) : t("ui.ips.still")}`,
                ),
                line("  ", t(x.then ? "ui.abuse.then" : "ui.abuse.not_then")),
                "",
              ])
            : [f.holdersKnown ? t("ui.abuse.no_holder") : null],
        )),
    ...block(
      t("ui.abuse.lines"),
      f.lines.length
        ? f.lines.flatMap((l) => [
            ...who(l),
            l.doubt && line("  ", doubtOf(t, l)),
            ...l.rows.map(row),
            "",
          ])
        : [t(nothing(f))],
    ),
    ...block(
      t("ui.abuse.limits"),
      [
        ...gaps.map((g) => line("-", g)),
        line("-", t("ui.abuse.meaning")),
        f.lines.some((l) => l.rows.some((r) => r.kind === "visit")) &&
          line("-", t("ui.abuse.visits_note")),
      ].map((l) => l || null),
    ),
    "",
  ]
    .filter((l) => typeof l === "string")
    .join("\n");
}

const nothing = (f: AbuseFound) =>
  f.unreachable.length || f.incomplete.length
    ? "ui.abuse.nothing_partial"
    : "ui.abuse.nothing";

/** `datetime-local` wants the person's own hour. */
const localNow = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
};

export function render(ctx: Ctx) {
  const { root, t, ui, call } = ctx;
  const exact = (iso: string) =>
    new Date(iso).toLocaleString(ui.lang, {
      dateStyle: "medium",
      timeStyle: "medium",
    });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const results = h("div", { className: "ps-stack" });

  const ip = h("input", {
    className: "mono",
    spellcheck: false,
    autocapitalize: "none",
    maxLength: 60,
  });
  const at = h("input", { type: "datetime-local", max: localNow() });
  const minutes = h("input", {
    type: "number",
    min: "1",
    max: "1440",
    value: "15",
  });
  const port = h("input", { type: "number", min: "1", max: "65535" });
  const host = h("input", {
    spellcheck: false,
    autocapitalize: "none",
    placeholder: "app.example.com",
    maxLength: 2048,
  });
  const inUtc = h("p", { className: "muted", role: "status" });
  const tellUtc = () => {
    inUtc.textContent = at.value
      ? t("ui.abuse.in_utc", { time: utc(new Date(at.value).toISOString()) })
      : "";
  };
  at.oninput = tellUtc;
  const when = field(t("ui.abuse.when"), at, {
    name: "at",
    hint: t("ui.abuse.zone", { zone }),
  });
  when.append(inUtc);

  const go = button(t("ui.common.search"), search, "primary");
  const form = h(
    "section",
    { className: "card" },
    h(
      "div",
      { className: "ps-columns" },
      field(t("ui.abuse.ip"), ip, { name: "ip", hint: t("ui.abuse.ip_hint") }),
      when,
      field(t("ui.abuse.minutes"), minutes, {
        name: "windowMinutes",
        hint: t("ui.abuse.minutes_hint"),
      }),
      field(`${t("ui.abuse.port")} (${t("ui.abuse.optional")})`, port, {
        name: "port",
        hint: t("ui.abuse.port_hint"),
      }),
      field(`${t("ui.abuse.host")} (${t("ui.abuse.optional")})`, host, {
        name: "host",
        hint: t("ui.abuse.host_hint"),
      }),
    ),
    h(
      "div",
      { className: "row" },
      go,
      h("span", { className: "muted" }, t("ui.abuse.recorded")),
    ),
  );
  // The sandboxed frame may not submit a form.
  form.onkeydown = (e) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    go.click();
  };

  // A number that is no number reads as empty, and would search everything.
  const numberOf = (node: HTMLInputElement) =>
    node.validity.badInput ? 0 : node.value === "" ? undefined : +node.value;

  async function search() {
    results.replaceChildren(skeleton(ctx));
    const name = host.value.trim();
    const got = await call("abuse.search", {
      ip: ip.value,
      at: at.value ? new Date(at.value).toISOString() : "",
      windowMinutes: numberOf(minutes) ?? 0,
      port: numberOf(port),
      host: name ? ascii(name) : undefined,
    });
    results.replaceChildren(...(got ? found(got.value) : []));
    results.querySelector("h2")?.focus();
  }

  function found(f: AbuseFound): Node[] {
    const visitsOnly = f.host !== null && f.port === null;
    const gaps = missing(t, f);
    return [
      h(
        "div",
        { className: "row ps-spread" },
        h(
          "div",
          null,
          h("h2", { tabIndex: -1 }, t("ui.abuse.results", { ip: f.ip })),
          h(
            "p",
            { className: "muted" },
            t("ui.abuse.span", {
              from: exact(f.from),
              to: exact(f.to),
              zone,
            }),
          ),
        ),
        button(t("ui.abuse.download"), () =>
          ui.download({
            name: `abuse-${f.ip}-${f.at.slice(0, 16)}Z.txt`.replaceAll(
              ":",
              "-",
            ),
            type: "text/plain",
            text: proofOf(t, f),
          }),
        ),
      ),
      ...gaps.map((g) => notice(g, "warn")),
      ...(visitsOnly
        ? []
        : [
            h("h2", null, t("ui.abuse.holders")),
            ...(f.holders.length
              ? f.holders.map((x) =>
                  h(
                    "section",
                    { className: "card" },
                    h(
                      "div",
                      null,
                      x.then
                        ? badge(t("ui.abuse.then"), "good")
                        : badge(t("ui.abuse.not_then"), "warn"),
                    ),
                    who(x),
                    h(
                      "p",
                      null,
                      t(x.to ? "ui.abuse.from_to" : "ui.abuse.since", {
                        from: exact(x.from),
                        to: x.to ? exact(x.to) : "",
                      }),
                    ),
                  ),
                )
              : f.holdersKnown
                ? [h("p", { className: "muted" }, t("ui.abuse.no_holder"))]
                : []),
          ]),
      h("h2", null, t("ui.abuse.lines")),
      h(
        "p",
        { className: "muted" },
        t(f.lines.length ? "ui.abuse.meaning" : nothing(f)),
      ),
      ...(f.lines.some((l) => l.rows.some((r) => r.kind === "visit"))
        ? [h("p", { className: "muted" }, t("ui.abuse.visits_note"))]
        : []),
      ...f.lines.map((l) => lines(l, f.at)),
    ];
  }

  function who(w: Holder | Lines) {
    const customer = w.owner?.customer;
    const service = w.owner?.service;
    return h(
      "div",
      { className: "ps-stack ps-tight" },
      h("strong", null, customer?.name ?? other(t, w)),
      customer &&
        h(
          "div",
          { className: "muted" },
          `${customer.email}, ${buyer(t, w.owner!)}`,
        ),
      !customer &&
        w.teamId !== null &&
        !("doubt" in w && w.doubt) &&
        h("div", { className: "muted" }, t("ui.ips.not_ours")),
      service &&
        h(
          "div",
          { className: "row" },
          bought(t, w.owner!),
          badge(t(`ui.common.state.${service.state}`)),
        ),
      h("div", { className: "muted" }, appOf(t, w)),
      (service || customer) &&
        h(
          "div",
          null,
          service
            ? button(t("ui.abuse.open_service"), () =>
                ui.open(
                  `/extensions/hosting/services?service=${encodeURIComponent(service.id)}`,
                ),
              )
            : button(t("ui.abuse.open_customer"), () =>
                ui.open(
                  `/extensions/hosting/customers?customer=${encodeURIComponent(customer!.id)}`,
                ),
              ),
        ),
    );
  }

  function lines(l: Lines, asked: string) {
    const time = Date.parse(asked);
    const away = (r: AbuseRow) => Math.abs(Date.parse(r.at) - time);
    const near = new Set(
      [...l.rows].sort((a, b) => away(a) - away(b)).slice(0, FEW),
    );
    const box = h("div", { className: "ps-stack" });
    const draw = (rows: AbuseRow[]) => {
      const connections = rows.filter((r) => r.kind === "connection");
      const visits = rows.filter((r) => r.kind === "visit");
      box.replaceChildren(
        ...(connections.length
          ? [
              table(
                t("ui.abuse.connections"),
                [
                  t("ui.abuse.col.time"),
                  t("ui.abuse.col.from"),
                  t("ui.abuse.col.to"),
                  t("ui.abuse.col.through"),
                ],
                connections.map((r) => [
                  h("span", { className: "ps-nowrap" }, exact(r.at)),
                  mono(endpoint(r.sourceIp, r.sourcePort)),
                  mono(
                    `${endpoint(r.destinationIp, r.destinationPort)} ${r.protocol}`,
                  ),
                  mono(r.egressIp),
                ]),
              ),
            ]
          : []),
        ...(visits.length
          ? [
              table(
                t("ui.abuse.visits"),
                [
                  t("ui.abuse.col.time"),
                  t("ui.abuse.col.visitor"),
                  t("ui.abuse.col.request"),
                  t("ui.abuse.col.status"),
                ],
                visits.map((r) => [
                  h("span", { className: "ps-nowrap" }, exact(r.at)),
                  mono(r.clientIp),
                  mono(`${r.method} ${r.host}${r.path}`),
                  r.status,
                ]),
              ),
            ]
          : []),
        ...(rows.length < l.rows.length
          ? [
              h(
                "div",
                { className: "row" },
                h(
                  "span",
                  { className: "muted" },
                  t("ui.abuse.nearest", {
                    shown: rows.length,
                    all: l.rows.length,
                  }),
                ),
                button(t("ui.abuse.show_all"), () => draw(l.rows)),
              ),
            ]
          : []),
      );
    };
    draw(l.rows.filter((r) => near.has(r)));
    return h(
      "section",
      { className: "card" },
      l.doubt && notice(doubtOf(t, l), "warn"),
      who(l),
      box,
    );
  }

  root.append(form, results);
}

const mono = (text: string) => h("span", { className: "mono ps-nowrap" }, text);

/** The logs keep a domain in its plain letters: `bücher.de` is `xn--bcher-kva.de` there. */
function ascii(name: string): string {
  try {
    return new URL(name.includes("://") ? name : `http://${name}`).hostname;
  } catch {
    return name;
  }
}
