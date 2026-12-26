import {
  badge,
  button,
  confirm,
  type Ctx,
  empty,
  h,
  initials,
  notice,
  select,
  table,
  tip,
  when,
} from "../shared/kit";
import { tableBones } from "../shared/bones";
import type { IpKind } from "../shared/types";
import type { Held, IpList } from "../staff/ips";
import { addSubnet, pickService, subnetPart } from "./ips/subnets";

type Address = IpList["addresses"][number];
type Server = IpList["servers"][number];

/** What can be done with an address. One left half way can only be finished. */
export const offers = (
  a: Address,
): ("finish" | "assign" | "release" | "open_server")[] =>
  a.unfinished
    ? ["finish"]
    : a.holder
      ? [a.owner?.service ? "release" : "open_server"]
      : a.kind === "dedicated" && a.onServer && !a.usual
        ? ["assign"]
        : [];
export const canChangeUse = (a: Address) =>
  !a.holder && !a.users && !a.unfinished;

/** What a subnet lists one by one: the rest is in its picture. */
const inSubnet = (a: Address) =>
  !!a.holder ||
  !!a.unfinished ||
  a.usual ||
  a.users > 0 ||
  (a.kind === "shared" && a.onServer);

const customerOf = (owner: Held | null, team: string | null) =>
  owner?.customer?.name ?? team;

/** Whose a team or an App is; a team we never sold to is said by its name. */
function whose(
  { t }: Ctx,
  owner: Held | null,
  team: string | null,
  app: string | null,
): HTMLElement {
  const name = customerOf(owner, team) ?? t("ui.ips.no_name");
  return h(
    "div",
    { className: "who" },
    initials(name),
    h(
      "div",
      null,
      h("div", null, name),
      owner?.customer || owner?.service
        ? h(
            "div",
            { className: "muted small" },
            owner.service
              ? t("ui.ips.service", {
                  product: owner.service.product_name,
                  order: owner.service.order_id,
                })
              : app,
          )
        : badge(t("ui.ips.not_ours")),
    ),
  );
}

/** What taking an address back does, in as many sentences as it has effects. */
export function lossOf(
  t: Ctx["t"],
  a: Address,
  addresses: Address[],
): string[] {
  const shared = addresses.some((x) => x.kind === "shared" && x.onServer);
  return [
    t("ui.ips.release_text", {
      customer: customerOf(a.owner, a.holder!.teamName) ?? "",
      address: a.address,
    }),
    a.left < a.sold && t("ui.ips.release_sold", { sold: a.sold, left: a.left }),
    !a.left && !shared && t("ui.ips.release_none"),
  ].filter((x) => x !== false);
}

export function render(ctx: Ctx) {
  const { root, actions, t, ui, call } = ctx;
  const help = h("div", { role: "status" });
  const columns = [
    ...["address", "use", "holder"].map((c) => t(`ui.ips.col.${c}`)),
    "",
  ];
  const past = ["had", "from", "to", "server"].map((c) => t(`ui.ips.col.${c}`));

  async function list(serverId?: string): Promise<void> {
    help.replaceChildren();
    root.replaceChildren(tableBones(ctx, columns, false));
    const got = await call("ips.list", serverId ? { serverId } : {});
    if (!got)
      return root.replaceChildren(
        button(t("ui.common.retry"), () => list(serverId)),
      );
    const { value } = got;
    if (value.serverId === null)
      return root.replaceChildren(
        empty("servers", t("ui.servers.empty"), t("ui.servers.empty_text")),
      );
    const server = value.servers.find((s) => s.id === value.serverId)!;
    const pick = select(
      value.servers.map((s) => ({ value: s.id, label: s.name })),
      server.id,
      (id) => list(id),
    );
    pick.ariaLabel = t("ui.ips.server");
    const again = () => list(server.id);
    actions.replaceChildren(
      ...(value.servers.length > 1 ? [pick] : []),
      button(
        t("ui.ips.add_subnet"),
        () => addSubnet(ctx, server, again),
        "primary",
        "plus",
      ),
    );
    const loose = value.addresses.filter((a) => a.subnet === null);
    const unset = loose.filter((a) => !a.kind && canChangeUse(a)).length;
    const narrow = columns.filter((c) => c !== t("ui.ips.col.use"));
    root.replaceChildren(
      ...(server.online ? [] : [notice(t("ui.ips.offline"), "warn")]),
      help,
      ...value.subnets.map((s) => {
        const inside = value.addresses.filter((a) => a.subnet === s.cidr);
        const shown = inside.filter(inSubnet);
        return subnetPart(ctx, server, s, inside, {
          owner: s.owner && whose(ctx, s.owner, s.team!.name, null),
          again,
          give: (address, serviceId) => give(address, serviceId, server),
          table:
            shown.length > 0 &&
            table(
              t("ui.ips.table", { server: s.cidr }),
              narrow,
              shown.map((a) =>
                row(a, value.addresses, server).filter((_, i) => i !== 1),
              ),
            ),
        });
      }),
      ...(loose.length
        ? [
            h(
              "section",
              { className: "stack" },
              value.subnets.length > 0 && h("h2", null, t("ui.ips.others")),
              unset > 0 &&
                h(
                  "p",
                  { className: "row nowrap" },
                  h("i", { className: "cell unset" }),
                  t("ui.ips.unset_count", { count: unset }),
                ),
              table(
                t("ui.ips.table", { server: server.name }),
                columns,
                loose.map((a) => row(a, value.addresses, server)),
              ),
            ),
          ]
        : value.subnets.length
          ? []
          : [empty("addresses", t("ui.ips.empty"), t("ui.ips.empty_text"))]),
    );
  }

  const row = (a: Address, all: Address[], server: Server) => {
    const runs = {
      finish: () => finish(a, server),
      assign: () => assign(a, server),
      release: () => release(a, all, server),
      open_server: () => openServer(server),
    };
    return [
      h(
        "div",
        { className: "row" },
        h("span", { className: "mono" }, a.address),
        a.usual &&
          tip(`usual-${a.address}`, t("ui.ips.usual"), t("ui.common.info")),
        !a.onServer &&
          server.online &&
          badge(t("ui.ips.not_on_server"), "warn"),
      ),
      canChangeUse(a)
        ? usage(a, server)
        : t(a.kind ? `ui.common.ip.${a.kind}` : "ui.ips.unused"),
      who(a),
      h(
        "div",
        { className: "row end" },
        ...offers(a).map((what) => {
          const node = button(t(`ui.ips.${what}`), runs[what]);
          node.disabled = !server.online && what !== "open_server";
          return node;
        }),
        button(t("ui.ips.history"), () => showHistory(a.address), "ghost"),
      ),
    ];
  };

  function who(a: Address) {
    if (a.unfinished)
      return h(
        "div",
        { className: "row" },
        whose(ctx, a.unfinished.owner, a.holder?.teamName ?? null, null),
        badge(t("ui.ips.unfinished"), "warn"),
      );
    if (a.holder)
      return whose(ctx, a.owner, a.holder.teamName, a.holder.appName);
    if (a.users) return t("ui.ips.users", { count: a.users });
    return h(
      "span",
      { className: "muted" },
      a.kind === "dedicated"
        ? t("ui.ips.free")
        : a.kind === "shared" && t("ui.ips.no_users"),
    );
  }

  function usage(a: Address, server: Server) {
    const node = select<IpKind | "none">(
      [
        { value: "none", label: t("ui.ips.unused") },
        { value: "shared", label: t("ui.common.ip.shared") },
        {
          value: "dedicated",
          label: t("ui.common.ip.dedicated"),
          disabled: a.usual,
        },
      ],
      a.kind ?? "none",
      async (v) => {
        const sure = await confirm(ctx, {
          title: t("ui.ips.use_title", { address: a.address }),
          text: t(`ui.ips.use_${v}`),
          action: t("ui.ips.change"),
        });
        const done =
          sure &&
          (await call("ips.set_kind", {
            serverId: server.id,
            address: a.address,
            kind: v === "none" ? null : v,
          }));
        if (done) await list(server.id);
        else node.value = a.kind ?? "none";
      },
    );
    if (!a.kind) node.className = "unset";
    node.ariaLabel = t("ui.ips.use_of", { address: a.address });
    node.disabled = !server.online;
    return node;
  }

  const openServer = (server: Server) =>
    ui.open(`/settings/servers/${encodeURIComponent(server.id)}?tab=network`);

  /** Deplo says only that it failed: these are the two causes a person can put right. */
  const showHelp = (server: Server) =>
    help.replaceChildren(
      notice(
        h(
          "div",
          { className: "row between" },
          h("p", null, t("ui.ips.assign_help")),
          button(t("ui.ips.open_server"), () => openServer(server)),
        ),
      ),
    );

  async function finish(a: Address, server: Server) {
    const { action, serviceId } = a.unfinished!;
    const { address } = a;
    const done =
      action === "assign"
        ? await call("ips.assign", { serverId: server.id, address, serviceId })
        : await call("ips.release", { address, serviceId });
    if (done) return list(server.id);
    if (action === "assign") showHelp(server);
  }

  const assign = (a: Address, server: Server) =>
    pickService(ctx, server.id, {
      title: t("ui.ips.assign_title", { address: a.address }),
      text: t("ui.ips.assign_text"),
      action: t("ui.ips.assign"),
      run: (serviceId) => give(a.address, serviceId, server),
    });

  async function give(address: string, serviceId: string, server: Server) {
    const done = await call("ips.assign", {
      serverId: server.id,
      address,
      serviceId,
    });
    if (done) void list(server.id);
    else showHelp(server);
    return !!done;
  }

  async function release(a: Address, all: Address[], server: Server) {
    const sure = await confirm(ctx, {
      title: t("ui.ips.release_title", { address: a.address }),
      text: h(
        "div",
        { className: "stack" },
        ...lossOf(t, a, all).map((s) => h("p", null, s)),
      ),
      action: t("ui.ips.release"),
      danger: true,
    });
    if (!sure) return;
    const done = await call("ips.release", {
      serviceId: a.owner!.service!.id,
      address: a.address,
    });
    if (done) await list(server.id);
  }

  async function showHistory(address: string) {
    const body = h("div", { className: "stack" }, tableBones(ctx, past, false));
    const title = h(
      "h2",
      { id: "ips-history" },
      t("ui.ips.history_title", { address }),
    );
    const dialog: HTMLDialogElement = h(
      "dialog",
      { className: "large", "aria-labelledby": title.id },
      title,
      body,
      h(
        "div",
        { className: "row end" },
        button(t("ui.common.close"), () => dialog.close()),
      ),
    );
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    const got = await call("ips.history", { address });
    if (!got) return body.replaceChildren();
    const { rows, cut } = got.value;
    body.replaceChildren(
      ...(cut ? [notice(t("ui.ips.history_cut"), "warn")] : []),
      rows.length
        ? table(
            t("ui.ips.history_title", { address }),
            past,
            rows.map((r) => [
              whose(ctx, r.owner, r.teamName, r.appName),
              when(ctx, r.assignedAt),
              r.releasedAt
                ? when(ctx, r.releasedAt)
                : badge(t("ui.ips.still"), "good"),
              r.serverName ?? t("ui.ips.server_gone"),
            ]),
          )
        : empty("history", t("ui.ips.history_empty")),
      h("p", { className: "muted small" }, t("ui.ips.history_help")),
    );
  }

  return list(ui.query.server);
}
