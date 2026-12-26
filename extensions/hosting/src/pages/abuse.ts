import type { AbuseRow } from "@deplocloud/sdk/manifest";
import { searching } from "../shared/art";
import { answerBones } from "../shared/bones";
import { icon } from "../shared/flat";
import {
  badge,
  button,
  choices,
  type Ctx,
  field,
  h,
  initials,
  notice,
  part,
  select,
  split,
  table,
} from "../shared/kit";
import type { AbuseFound, Found } from "../staff/abuse";
import { facts } from "./services";

/** Lines shown before somebody asks for all of them. */
const FEW = 20;
/** As many as the answer on top names one by one. */
const NAMED = 3;
const MINUTES = [1, 5, 15, 60, 360, 1440];

type T = Ctx["t"];
type Show = (iso: string) => string;

const utc: Show = (iso) =>
  `${new Date(iso).toISOString().slice(0, 19).replace("T", " ")} UTC`;
const endpoint = (ip: string, port: number) =>
  `${ip.includes(":") ? `[${ip}]` : ip}:${port}`;

/** A name, a path and a domain are written by others: none may look like more than one fact. */
const clean = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?")
    .replace(/\s+/g, " ")
    .trim();

const proven = (x: Found) => !x.doubt && x.teamId !== null;
const teamOf = (x: Found) => x.teamName ?? x.teamId ?? "";
const nameOf = (x: Found) => x.customer?.name ?? teamOf(x);
const titleOf = (t: T, x: Found) =>
  x.teamId === null
    ? t("ui.abuse.unknown")
    : x.doubt
      ? t("ui.abuse.unsure")
      : nameOf(x);
const orderOf = (t: T, { service }: Found) =>
  service &&
  t("ui.ips.service", {
    product: service.product_name,
    order: service.order_id,
  });
const datesOf = (t: T, x: Found, show: Show) =>
  x.since &&
  t(x.until ? "ui.abuse.from_to" : "ui.abuse.since", {
    from: show(x.since),
    to: x.until ? show(x.until) : "",
  });
const whyOf = (t: T, x: Found, f: AbuseFound, show: Show) =>
  x.doubt &&
  t(`ui.abuse.doubt.${x.doubt}`, {
    team: teamOf(x),
    date: x.began ? show(x.began) : "",
    time: show(f.at),
    holder: x.holders.join(", ") || t("ui.abuse.somebody"),
  });
const todayOf = (t: T, x: Found) =>
  x.nowTeamName && t("ui.abuse.now_team", { team: x.nowTeamName });

/** What the search could not see: it goes with the result, on the page and in the file. */
function missing(t: T, f: AbuseFound): string[] {
  const at = (reason: string) =>
    f.unreachable.filter((s) => s.reason === reason).map((s) => s.serverName);
  return [
    ...(["offline", "stopped", "outdated", "removed"] as const).map(
      (r) => [r, at(r)] as const,
    ),
    ...(["incomplete", "lost", "trimmed", "unseen", "addedLater"] as const).map(
      (k) => [k, f[k]] as const,
    ),
  ]
    .filter(([, servers]) => servers.length)
    .map(([gap, servers]) =>
      t(`ui.abuse.gap.${gap}`, { servers: servers.join(", "), ip: f.ip }),
    )
    .concat(
      f.more && !f.cut ? t("ui.abuse.more") : [],
      f.holdersKnown ? [] : t("ui.abuse.holders_cut"),
    );
}

/** The one sentence that answers: it names only who the log and the dates prove. */
export function answerOf(t: T, f: AbuseFound, show: Show): string {
  if (!f.searched) return t("ui.abuse.answer.not_searched", { ip: f.ip });
  if (f.cut) return t("ui.abuse.answer.cut", { time: show(f.at) });
  const sure = f.found.filter(proven);
  const names = new Map(sure.map((x) => [x.teamId, nameOf(x)]));
  if (names.size === 1) {
    const away = (r: AbuseRow) => Math.abs(Date.parse(r.at) - Date.parse(f.at));
    const near = sure
      .flatMap((x) => x.rows)
      .reduce((a, b) => (away(b) < away(a) ? b : a));
    return t("ui.abuse.answer.one", {
      name: nameOf(sure[0]),
      time: show(near.at),
    });
  }
  if (names.size > NAMED)
    return t("ui.abuse.answer.many", { count: names.size });
  if (names.size)
    return t("ui.abuse.answer.some", { names: [...names.values()].join(", ") });
  if (f.found.some((x) => x.rows.length)) return t("ui.abuse.answer.unsure");
  if (f.found.length) return t("ui.abuse.answer.no_lines");
  return t(
    missing(t, f).length ? "ui.abuse.nothing_partial" : "ui.abuse.nothing",
  );
}

const visitsOnly = (f: AbuseFound) => f.host !== null && f.port === null;

/** The result as a file to send: one fact a line, every time in UTC, and the ids that tell two alike apart. */
export function proofOf(t: T, f: AbuseFound): string {
  const says = (label: string, value: string | null | undefined | false) =>
    value ? `${t(label)}: ${clean(value)}` : null;
  const row = (r: AbuseRow) =>
    `  ${clean(
      [
        utc(r.at),
        r.serverName,
        ...(r.kind === "connection"
          ? [
              r.protocol,
              `${endpoint(r.sourceIp, r.sourcePort)} -> ${endpoint(r.destinationIp, r.destinationPort)}`,
              t("ui.abuse.through", { ip: r.egressIp }),
            ]
          : // What the visitor wrote goes last: it cannot pass for the rest.
            [r.clientIp, r.status, r.method, `${r.host}${r.path}`]),
      ]
        .filter(Boolean)
        .join(" "),
    )}`;
  const who = (x: Found) => [
    x.customer ? null : clean(titleOf(t, x)),
    says("ui.abuse.name", x.customer?.name),
    says("ui.abuse.email", x.customer?.email),
    says("ui.abuse.number", x.customer && numberOf(t, x.customer)),
    says("ui.abuse.why", whyOf(t, x, f, utc)),
    says("ui.ips.to", x.service && `${x.service.id}, ${orderOf(t, x)}`),
    says("ui.abuse.app", [x.appId, x.appName].filter(Boolean).join(", ")),
    says("ui.abuse.team", [x.teamId, x.teamName].filter(Boolean).join(", ")),
    todayOf(t, x) && clean(todayOf(t, x)!),
    x.then !== null &&
      `${t(x.then ? "ui.abuse.then" : "ui.abuse.not_then")}. ${datesOf(t, x, utc) ?? ""}`,
    x.address === "shared" && t("ui.abuse.shared"),
    ...x.rows.map(row),
    "",
  ];
  const under = (title: string) => ["", title, "-".repeat(title.length)];
  return [
    t("ui.abuse.title"),
    "",
    clean(answerOf(t, f, utc)),
    "",
    says("ui.abuse.ip", f.ip),
    says("ui.abuse.when", utc(f.at)),
    says("ui.abuse.searched", `${utc(f.from)} - ${utc(f.to)}`),
    says("ui.abuse.port", f.port !== null && String(f.port)),
    says("ui.abuse.host", f.host),
    says("ui.abuse.made", utc(f.searchedAt)),
    ...(f.found.length ? under(t("ui.abuse.list")) : []),
    ...f.found.flatMap(who),
    ...under(t("ui.abuse.limits")),
    ...[
      ...missing(t, f),
      t("ui.abuse.meaning"),
      visitsOnly(f) && t("ui.abuse.visits_note"),
    ]
      .filter((l) => typeof l === "string")
      .map((l) => `- ${clean(l)}`),
    "",
  ]
    .filter((l) => typeof l === "string")
    .join("\n");
}

const numberOf = (t: T, c: NonNullable<Found["customer"]>) =>
  `${c.billing_id} (${c.billing ?? t("ui.abuse.billing_gone")})`;

/** Lines that read the same are one, with how many: only the port they came from tells them apart. */
export function alike(
  rows: AbuseRow[],
): { row: AbuseRow; count: number; ports: number }[] {
  const seen = new Map<string, { row: AbuseRow; at: AbuseRow[] }>();
  for (const row of rows) {
    const second = row.at.slice(0, 19);
    const key = JSON.stringify({ ...row, at: second, sourcePort: null });
    const same = seen.get(key);
    if (same) same.at.push(row);
    else seen.set(key, { row, at: [row] });
  }
  return [...seen.values()].map(({ row, at }) => ({
    row,
    count: at.length,
    ports: new Set(at.map((r) => r.kind === "connection" && r.sourcePort)).size,
  }));
}

/** `datetime-local` wants the hour on the clock of whoever reads it. */
const onTheClock = (zone: Zone) => {
  const now = new Date();
  return new Date(
    now.getTime() - (zone === "utc" ? 0 : now.getTimezoneOffset() * 60_000),
  )
    .toISOString()
    .slice(0, 19);
};
type Zone = "local" | "utc";

export function render(ctx: Ctx) {
  const { root, t, ui, call } = ctx;
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let zone: Zone = "local";
  const inZone =
    (z: Zone): Show =>
    (iso) =>
      new Date(iso).toLocaleString(ui.lang, {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: z === "utc" ? "UTC" : undefined,
      });
  const results = h("div", { className: "stack wide" });

  const ip = h("input", {
    className: "mono",
    spellcheck: false,
    autocapitalize: "none",
    maxLength: 60,
  });
  const at = h("input", {
    type: "datetime-local",
    step: "1",
    max: onTheClock("local"),
  });
  const asked = () =>
    at.value && new Date(`${at.value}${zone === "utc" ? "Z" : ""}`);
  const other = h("p", { className: "muted small", role: "status" });
  const tellOther = () => {
    const time = asked();
    other.textContent = time
      ? t("ui.abuse.that_is", {
          time:
            zone === "utc"
              ? `${inZone("local")(time.toISOString())} (${here})`
              : utc(time.toISOString()),
        })
      : "";
  };
  at.oninput = tellOther;
  const when = field(t("ui.abuse.when"), at, { name: "at" });
  when.append(other);
  const clock = select<Zone>(
    [
      { value: "local", label: t("ui.abuse.zone_local", { zone: here }) },
      { value: "utc", label: "UTC" },
    ],
    zone,
    (z) => {
      zone = z;
      at.max = onTheClock(z);
      tellOther();
    },
  );
  const span = (minutes: number) =>
    new Intl.NumberFormat(ui.lang, {
      style: "unit",
      unit: minutes < 60 ? "minute" : "hour",
      unitDisplay: "long",
    }).format(minutes < 60 ? minutes : minutes / 60);
  const minutes = select(
    MINUTES.map((m) => ({ value: String(m), label: span(m) })),
    "15",
  );
  const port = h("input", { type: "number", min: "1", max: "65535" });
  const portField = field(
    `${t("ui.abuse.port")} (${t("ui.abuse.optional")})`,
    port,
    { name: "port", hint: t("ui.abuse.port_hint") },
  );
  const host = h("input", {
    spellcheck: false,
    autocapitalize: "none",
    placeholder: "app.example.com",
    maxLength: 2048,
  });
  const hostField = field(t("ui.abuse.host"), host, { name: "host" });
  let log: "connections" | "visits" = "connections";
  const look = choices(
    t("ui.abuse.look"),
    (["connections", "visits"] as const).map((value) => ({
      value,
      label: t(`ui.abuse.${value}`),
      text: t(`ui.abuse.look_${value}`),
      mark: h(
        "span",
        { className: "tile" },
        icon(value === "visits" ? "globe" : "network"),
      ),
    })),
    log,
    (v) => {
      log = v;
      portField.hidden = v === "visits";
      hostField.hidden = v === "connections";
    },
    "look",
  );
  hostField.hidden = true;

  const go = button(t("ui.common.search"), search, "primary", "search");
  const form = h(
    "section",
    { className: "stack wide" },
    part(t("ui.abuse.look"), look),
    h(
      "div",
      { className: "columns" },
      field(t("ui.abuse.ip"), ip, { name: "ip", hint: t("ui.abuse.ip_hint") }),
      hostField,
      portField,
    ),
    h(
      "div",
      { className: "columns" },
      when,
      field(t("ui.abuse.zone"), clock, { hint: t("ui.abuse.zone_hint") }),
      field(t("ui.abuse.minutes"), minutes, { name: "windowMinutes" }),
    ),
    h(
      "div",
      { className: "row" },
      go,
      h("span", { className: "muted small" }, t("ui.abuse.recorded")),
    ),
  );
  // The sandboxed frame may not submit a form.
  form.onkeydown = (e) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    go.click();
  };

  async function search() {
    results.replaceChildren(answerBones(ctx));
    const time = asked();
    const [show, where] = [inZone(zone), zone === "utc" ? "UTC" : here];
    const got = await call("abuse.search", {
      ip: ip.value,
      at: time ? time.toISOString() : "",
      windowMinutes: Number(minutes.value),
      ...(log === "visits"
        ? { host: ascii(host.value.trim()) }
        : // A number that is no number reads as empty, and would search every port.
          port.value || port.validity.badInput
          ? { port: Number(port.value) }
          : {}),
    });
    results.replaceChildren(...(got ? found(got.value, show, where) : []));
    results.querySelector("h2")?.focus();
  }

  function found(f: AbuseFound, show: Show, zone: string): Node[] {
    const gaps = missing(t, f);
    const sure = f.searched && !f.cut && f.found.some(proven);
    const servers = new Set(
      f.found.flatMap((x) => x.rows.map((r) => r.serverName)),
    ).size;
    return [
      h(
        "div",
        { className: "row between" },
        h(
          "div",
          null,
          h("h2", { tabIndex: -1 }, t("ui.abuse.results", { ip: f.ip })),
          h(
            "p",
            { className: "muted" },
            t("ui.abuse.span", { from: show(f.from), to: show(f.to), zone }),
          ),
        ),
        button(t("ui.abuse.download"), () =>
          ui.download({
            name: `abuse-${f.ip}-${f.at.slice(0, 19)}Z.txt`.replaceAll(
              ":",
              "-",
            ),
            type: "text/plain",
            text: proofOf(t, f),
          }),
        ),
      ),
      notice(
        h(
          "div",
          { className: "stack tight" },
          h("strong", null, answerOf(t, f, show)),
          f.found.length > 0 && h("p", null, t("ui.abuse.meaning")),
          visitsOnly(f) &&
            f.found.length > 0 &&
            h("p", null, t("ui.abuse.visits_note")),
        ),
        sure ? "" : "warn",
      ),
      ...(gaps.length
        ? [
            notice(
              h(
                "div",
                { className: "stack tight" },
                ...gaps.map((g) => h("p", null, g)),
              ),
              "warn",
            ),
          ]
        : []),
      ...f.found.map((x) => box(x, f, show, servers > 1)),
    ];
  }

  function box(x: Found, f: AbuseFound, show: Show, manyServers: boolean) {
    const { customer } = x;
    const service = f.may.services && x.service;
    const opens = service || (f.may.customers && customer);
    const dates = datesOf(t, x, show);
    const app = x.appName ?? x.appId;
    return h(
      "section",
      { className: "found" },
      h(
        "div",
        { className: "row between" },
        h(
          "div",
          { className: "who" },
          initials(proven(x) ? nameOf(x) : "?"),
          h(
            "div",
            null,
            h("h3", null, titleOf(t, x)),
            customer &&
              h(
                "p",
                { className: "muted small" },
                `${customer.email}, ${t("ui.abuse.number")} ${numberOf(t, customer)}`,
              ),
          ),
          x.teamId !== null && !x.sold && badge(t("ui.ips.not_ours")),
        ),
        opens &&
          (service
            ? button(t("ui.abuse.open_service"), () =>
                ui.open(
                  `/extensions/hosting/services?service=${encodeURIComponent(service.id)}`,
                ),
              )
            : button(t("ui.abuse.open_customer"), () =>
                ui.open(
                  `/extensions/hosting/customers?customer=${encodeURIComponent(customer!.id)}`,
                ),
              )),
      ),
      x.doubt && notice(whyOf(t, x, f, show), "warn"),
      todayOf(t, x) && h("p", null, todayOf(t, x)),
      x.then !== null &&
        h(
          "div",
          { className: "row" },
          badge(
            t(x.then ? "ui.abuse.then" : "ui.abuse.not_then"),
            x.then && !x.doubt ? "good" : "",
          ),
          h("span", { className: "muted" }, dates),
        ),
      facts([
        [
          t("ui.ips.to"),
          x.service &&
            h(
              "div",
              { className: "row" },
              orderOf(t, x),
              badge(t(`ui.common.state.${x.service.state}`)),
            ),
        ],
        [t("ui.abuse.app"), app],
        [t("ui.ips.title"), x.address === "shared" && t("ui.abuse.shared")],
      ]),
      x.rows.length > 0 && lines(x.rows, f.at, show, manyServers),
    );
  }

  function lines(
    rows: AbuseRow[],
    asked: string,
    show: Show,
    manyServers: boolean,
  ) {
    const time = Date.parse(asked);
    const all = alike(rows);
    const away = (g: (typeof all)[number]) =>
      Math.abs(Date.parse(g.row.at) - time);
    const near = new Set(
      [...all].sort((a, b) => away(a) - away(b)).slice(0, FEW),
    );
    const list = h("div", { className: "stack" });
    const draw = (some: typeof all) => {
      const of = (
        kind: AbuseRow["kind"],
        columns: string[],
        cells: (g: (typeof all)[number]) => (Node | string | number)[],
      ) => {
        const these = some.filter((g) => g.row.kind === kind);
        return these.length
          ? [
              table(
                t(`ui.abuse.${kind}s`),
                [
                  t("ui.abuse.col.time"),
                  ...columns.map((c) => t(`ui.abuse.col.${c}`)),
                  ...(manyServers ? [t("ui.ips.col.server")] : []),
                ],
                these.map((g) => [
                  h(
                    "div",
                    { className: "row" },
                    h("span", null, show(g.row.at)),
                    g.count > 1 &&
                      badge(t("ui.abuse.times", { count: g.count })),
                  ),
                  ...cells(g),
                  ...(manyServers ? [g.row.serverName] : []),
                ]),
              ),
            ]
          : [];
      };
      list.replaceChildren(
        ...of("connection", ["to", "from", "through"], ({ row, ports }) =>
          row.kind === "connection"
            ? [
                mono(
                  `${endpoint(row.destinationIp, row.destinationPort)} ${row.protocol}`,
                ),
                mono(
                  ports > 1
                    ? row.sourceIp
                    : endpoint(row.sourceIp, row.sourcePort),
                ),
                mono(row.egressIp),
              ]
            : [],
        ),
        ...of("visit", ["request", "visitor", "status"], ({ row }) =>
          row.kind === "visit"
            ? [
                mono(`${row.method} ${row.host}${row.path}`),
                mono(row.clientIp),
                row.status,
              ]
            : [],
        ),
        ...(some.length < all.length
          ? [
              h(
                "div",
                { className: "row" },
                h("span", { className: "muted" }, t("ui.abuse.nearest")),
                button(t("ui.abuse.show_all"), () => draw(all)),
              ),
            ]
          : []),
      );
    };
    draw(all.filter((g) => near.has(g)));
    return list;
  }

  root.append(split([form], [searching()]), results);
}

const mono = (text: string) => h("span", { className: "mono" }, text);

/** The logs keep a domain in its plain letters: `bücher.de` is `xn--bcher-kva.de` there. */
function ascii(name: string): string {
  try {
    return (
      name && new URL(name.includes("://") ? name : `http://${name}`).hostname
    );
  } catch {
    return name;
  }
}
