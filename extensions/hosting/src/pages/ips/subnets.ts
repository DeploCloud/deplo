import {
  button,
  type Child,
  choices,
  confirm,
  type Ctx,
  field,
  h,
  initials,
  meter,
} from "../../shared/kit";
import { icon } from "../../shared/flat";
import type { IconName } from "../../shared/icons";
import { addressesOf } from "../../shared/subnet";
import type { IpList } from "../../staff/ips";

type Address = IpList["addresses"][number];
type Server = IpList["servers"][number];
type Subnet = IpList["subnets"][number];
type Use = Subnet["use"];
type Again = () => unknown;

const USES: Record<Use, IconName> = {
  dedicated: "network",
  team: "user",
  shared: "layers",
};
const mark = (name: IconName, look = "") =>
  h("span", { className: `tile ${look}` }, icon(name));

const pickUse = ({ t }: Ctx, now: Use, pick: (u: Use) => void, locked = "") =>
  h(
    "div",
    { className: "stack uses" },
    h("strong", null, t("ui.ips.who_gets")),
    locked && h("p", { className: "muted small" }, locked),
    choices(
      t("ui.ips.who_gets"),
      (Object.keys(USES) as Use[]).map((value) => ({
        value,
        label: t(`ui.ips.sub.${value}`),
        text: t(`ui.ips.sub.${value}_text`),
        mark: mark(USES[value]),
        disabled: !!locked,
      })),
      now,
      pick,
      "use",
    ),
  );

export async function addSubnet(ctx: Ctx, server: Server, again: Again) {
  const { t, call } = ctx;
  let use: Use = "dedicated";
  const cidr = h("input", {
    type: "text",
    className: "mono",
    maxLength: 50,
    placeholder: "203.0.113.0/29",
    spellcheck: false,
    autofocus: true,
  });
  const added = await confirm(ctx, {
    title: t("ui.ips.add_title", { server: server.name }),
    text: h(
      "div",
      { className: "stack wide" },
      field(t("ui.ips.subnet"), cidr, {
        name: "cidr",
        hint: t("ui.ips.add_help"),
      }),
      pickUse(ctx, use, (u) => {
        use = u;
      }),
    ),
    action: t("ui.ips.add_subnet"),
    run: async () =>
      !!(await call("ips.set_subnet", {
        serverId: server.id,
        cidr: cidr.value,
        use,
      })),
  });
  if (added) await again();
}

/** One of the server's services, found by customer or order. `run` says whether it is done. */
export function pickService(
  ctx: Ctx,
  serverId: string,
  ask: {
    title: string;
    text: string;
    action: string;
    first?: Child;
    run: (serviceId: string) => Promise<boolean>;
  },
): Promise<boolean> {
  const { t, call } = ctx;
  let serviceId = "";
  const search = h("input", {
    type: "search",
    maxLength: 200,
    placeholder: t("ui.ips.search"),
    ariaLabel: t("ui.ips.search"),
  });
  const found = h("div", { className: "scroll" });
  const count = h("p", { className: "muted small", role: "status" });
  let last = 0;
  async function look() {
    const mine = ++last;
    const got = await call("ips.services", { serverId, search: search.value });
    // An older answer never covers a newer one.
    if (!got || mine !== last) return;
    const { services, more } = got.value;
    serviceId = "";
    go.disabled = true;
    found.replaceChildren(
      choices(
        t("ui.ips.to"),
        services.map((s) => ({
          value: s.id,
          label: s.customer,
          text: t("ui.ips.service", {
            product: s.product_name,
            order: s.order_id,
          }),
          mark: initials(s.customer),
        })),
        null,
        (id) => {
          serviceId = id;
          go.disabled = false;
        },
        "serviceId",
      ),
    );
    count.textContent = more
      ? t("ui.ips.more_services")
      : services.length
        ? ""
        : t(search.value.trim() ? "ui.common.no_results" : "ui.ips.no_service");
  }
  let wait: ReturnType<typeof setTimeout>;
  search.oninput = () => {
    clearTimeout(wait);
    wait = setTimeout(look, 300);
  };
  const asked = confirm(ctx, {
    title: ask.title,
    text: h(
      "div",
      { className: "stack" },
      h("p", { className: "muted" }, ask.text),
      ask.first,
      search,
      found,
      count,
    ),
    action: ask.action,
    run: () => ask.run(serviceId),
  });
  // The dialog is open already: nothing to press until a service is picked.
  const go = document
    .querySelector("dialog[open]")!
    .querySelector<HTMLButtonElement>("button.primary")!;
  go.disabled = true;
  void look();
  return asked;
}

type Look = "used" | "free" | "out" | "main";
const lookOf = (s: Subnet, address: string, a: Address | undefined): Look =>
  a?.usual
    ? "main"
    : s.leftOut.includes(address)
      ? "out"
      : a?.holder || a?.unfinished || a?.users
        ? "used"
        : "free";

/** Every address of a small subnet, each a square; how full it is, for a bigger one. */
function picture(
  { t }: Ctx,
  s: Subnet,
  inside: Address[],
  give?: (address: string) => unknown,
) {
  const all = addressesOf(s.cidr);
  const used = s.use === "shared" ? inside.filter((a) => a.users) : null;
  const held = used?.length ?? s.held;
  const counts = h(
    "p",
    { className: "row small legend" },
    ...(
      [
        ["used", held],
        ["free", s.size === null ? null : s.size - held],
        ["main", inside.filter((a) => a.usual).length || null],
        ["out", s.leftOut.length || null],
      ] as const
    ).map(
      ([look, count]) =>
        count !== null &&
        h(
          "span",
          { className: "row nowrap" },
          h("i", { className: `cell ${look}` }),
          t(`ui.ips.count.${look}`, { count }),
        ),
    ),
  );
  if (!all)
    return h(
      "div",
      { className: "stack" },
      s.size !== null && meter(held, s.size),
      counts,
    );
  const known = new Map(inside.map((a) => [a.address, a]));
  const told = all.length <= 32;
  return h(
    "div",
    { className: "stack" },
    // The list under it and the counts say the same in words.
    h(
      "div",
      { className: `cells ${told ? "told" : ""}`, "aria-hidden": "true" },
      ...all.map((address) => {
        const look = lookOf(s, address, known.get(address));
        const free = look === "free" && give;
        return h(
          "span",
          {
            className: `cell ${look} ${free ? "open" : ""}`,
            title: address,
            onclick: free ? () => give(address) : null,
          },
          told && address.slice(address.lastIndexOf(".")),
        );
      }),
    ),
    counts,
  );
}

export function subnetPart(
  ctx: Ctx,
  server: Server,
  s: Subnet,
  inside: Address[],
  o: {
    owner: Child;
    table: Child;
    again: Again;
    give: (address: string, serviceId: string) => Promise<boolean>;
  },
) {
  const { t, call } = ctx;
  const { cidr } = s;
  const serverId = server.id;

  function giveOne(first: string) {
    const address = h("input", {
      type: "text",
      className: "mono",
      value: first,
      maxLength: 50,
      spellcheck: false,
    });
    return pickService(ctx, serverId, {
      title: t("ui.ips.give_title", { cidr }),
      text: t("ui.ips.assign_text"),
      first: field(t("ui.ips.col.address"), address, { name: "address" }),
      action: t("ui.ips.give"),
      run: (serviceId) => o.give(address.value.trim().toLowerCase(), serviceId),
    });
  }

  const pickCustomer = async () =>
    (await pickService(ctx, serverId, {
      title: t("ui.ips.pick_title", { cidr }),
      text: t("ui.ips.pick_text"),
      action: t("ui.ips.pick_customer"),
      run: async (serviceId) =>
        !!(await call("ips.set_subnet", {
          serverId,
          cidr,
          use: "team",
          serviceId,
        })),
    })) && o.again();

  async function manage() {
    let use = s.use;
    let removing = false;
    const before = s.leftOut.join("\n");
    const out = h("textarea", {
      className: "mono",
      rows: Math.min(6, s.leftOut.length + 2),
      value: before,
      spellcheck: false,
      autofocus: true,
    });
    const asked = confirm(ctx, {
      title: t("ui.ips.manage_title", { cidr }),
      text: h(
        "div",
        { className: "stack wide" },
        pickUse(
          ctx,
          use,
          (u) => {
            use = u;
          },
          s.held ? t("ui.ips.locked") : "",
        ),
        field(t("ui.ips.left_out"), out, {
          name: "leftOut",
          hint: t("ui.ips.left_out_hint"),
        }),
        h(
          "div",
          null,
          button(
            t("ui.ips.remove_subnet"),
            () => {
              removing = true;
              document
                .querySelector<HTMLDialogElement>("dialog[open]")!
                .close();
            },
            "ghost",
          ),
        ),
      ),
      action: t("ui.common.save"),
      run: async () => {
        if (
          use !== s.use &&
          !(await call("ips.set_subnet", { serverId, cidr, use }))
        )
          return false;
        const addresses = out.value.split(/[\s,]+/).filter(Boolean);
        return (
          addresses.join("\n") === before ||
          !!(await call("ips.leave_out", { serverId, cidr, addresses }))
        );
      },
    });
    if (await asked) return o.again();
    if (!removing) return;
    const gone = await confirm(ctx, {
      title: t("ui.ips.remove_title", { cidr }),
      text: t("ui.ips.remove_text"),
      action: t("ui.common.remove"),
      danger: true,
      run: async () => !!(await call("ips.remove_subnet", { serverId, cidr })),
    });
    if (gone) await o.again();
  }

  const gives = s.use === "dedicated" && server.online && s.nextFree;
  const waits = s.use === "team" && !s.team;
  return h(
    "section",
    { className: "panel" },
    h(
      "div",
      { className: "row between" },
      h(
        "div",
        { className: "who" },
        mark(USES[s.use], waits ? "unset" : ""),
        h(
          "div",
          null,
          h("h2", { className: "mono" }, cidr),
          h(
            "p",
            { className: "muted small" },
            t(waits ? "ui.ips.no_customer" : `ui.ips.sub.${s.use}`),
          ),
        ),
      ),
      h(
        "div",
        { className: "row" },
        o.owner,
        waits && button(t("ui.ips.pick_customer"), pickCustomer),
        gives && button(t("ui.ips.give"), () => giveOne(s.nextFree!)),
        button(t("ui.ips.manage"), manage, "ghost"),
      ),
    ),
    picture(ctx, s, inside, gives ? giveOne : undefined),
    o.table,
  );
}
