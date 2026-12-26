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
  when,
} from "../shared/kit";
import type { IpKind } from "../shared/types";
import type { Held, IpList } from "../staff/ips";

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

const customerOf = (owner: Held | null, team: string | null) =>
  owner?.customer?.name ?? team;

/** Whose a team or an App is; a team we never sold to is said by its name. */
function whose(
  { t }: Ctx,
  owner: Held | null,
  team: string | null,
  app: string | null,
): HTMLElement {
  return h(
    "div",
    { className: "ps-holder" },
    h("div", null, customerOf(owner, team) ?? t("ui.ips.no_name")),
    owner?.customer || owner?.service
      ? h(
          "div",
          { className: "muted" },
          owner.service
            ? t("ui.ips.service", {
                product: owner.service.product_name,
                order: owner.service.order_id,
              })
            : app,
        )
      : badge(t("ui.ips.not_ours")),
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
  const { root, t, ui, call } = ctx;
  const help = h("div", { role: "status" });

  async function list(serverId?: string): Promise<void> {
    help.replaceChildren();
    root.replaceChildren(skeleton(ctx));
    const got = await call("ips.list", serverId ? { serverId } : {});
    if (!got)
      return root.replaceChildren(
        button(t("ui.common.retry"), () => list(serverId)),
      );
    const { value } = got;
    if (value.serverId === null)
      return root.replaceChildren(empty(t("ui.ips.no_server")));
    const server = value.servers.find((s) => s.id === value.serverId)!;
    root.replaceChildren(
      h(
        "div",
        { className: "ps-stack" },
        value.servers.length > 1 &&
          h(
            "div",
            { className: "ps-narrow" },
            field(
              t("ui.ips.server"),
              select(
                value.servers.map((s) => ({ value: s.id, label: s.name })),
                server.id,
                (id) => list(id),
              ),
            ),
          ),
        h("p", { className: "muted" }, t("ui.ips.help")),
        !server.online && notice(t("ui.ips.offline"), "warn"),
      ),
      help,
      value.addresses.length
        ? table(
            t("ui.ips.table", { server: server.name }),
            [
              t("ui.ips.col.address"),
              t("ui.ips.col.use"),
              t("ui.ips.col.holder"),
              "",
            ],
            value.addresses.map((a) => row(a, value.addresses, server)),
          )
        : empty(t("ui.ips.empty")),
    );
  }

  const row = (a: Address, all: Address[], server: Server) => {
    const actions = {
      finish: () => finish(a, server),
      assign: () => assign(a, server),
      release: () => release(a, all, server),
      open_server: () => openServer(server),
    };
    return [
      h(
        "div",
        null,
        h("div", { className: "mono ps-nowrap" }, a.address),
        a.usual && h("div", { className: "muted" }, t("ui.ips.usual")),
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
        { className: "row ps-actions" },
        ...offers(a).map((what) => {
          const node = button(t(`ui.ips.${what}`), actions[what]);
          node.disabled = !server.online && what !== "open_server";
          return node;
        }),
        button(t("ui.ips.history"), () => showHistory(a.address)),
      ),
    ];
  };

  function who(a: Address) {
    if (a.unfinished)
      return h(
        "div",
        null,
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
          { className: "ps-stack" },
          h("p", null, t("ui.ips.assign_help")),
          h(
            "div",
            null,
            button(t("ui.ips.open_server"), () => openServer(server)),
          ),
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

  async function assign(a: Address, server: Server) {
    let serviceId = "";
    const search = h("input", { type: "search", maxLength: 200 });
    const found = select([], "", (id) => {
      serviceId = id;
      go.disabled = !id;
    });
    const count = h("p", { className: "muted", role: "status" });
    let last = 0;
    async function look() {
      const mine = ++last;
      const got = await call("ips.services", {
        serverId: server.id,
        search: search.value,
      });
      // An older answer never covers a newer one.
      if (!got || mine !== last) return;
      const { services, more } = got.value;
      serviceId = "";
      go.disabled = true;
      found.replaceChildren(
        h("option", { value: "" }, t("ui.ips.choose")),
        ...services.map((s) =>
          h(
            "option",
            { value: s.id },
            `${s.customer}: ${t("ui.ips.service", {
              product: s.product_name,
              order: s.order_id,
            })}`,
          ),
        ),
      );
      found.value = "";
      count.textContent = more
        ? t("ui.ips.more_services")
        : services.length
          ? ""
          : t(
              search.value.trim()
                ? "ui.common.no_results"
                : "ui.ips.no_service",
            );
    }
    let wait: ReturnType<typeof setTimeout>;
    search.oninput = () => {
      clearTimeout(wait);
      wait = setTimeout(look, 300);
    };
    const asked = confirm(ctx, {
      title: t("ui.ips.assign_title", { address: a.address }),
      text: h(
        "div",
        { className: "ps-stack" },
        h("p", null, t("ui.ips.assign_text")),
        field(t("ui.ips.search"), search),
        field(t("ui.ips.to"), found),
        count,
      ),
      action: t("ui.ips.assign"),
    });
    // The dialog is open already: nothing to press until a service is picked.
    const go = document
      .querySelector("dialog[open]")!
      .querySelector<HTMLButtonElement>("button.primary")!;
    go.disabled = true;
    await look();
    if (!(await asked)) return;
    const done = await call("ips.assign", {
      serverId: server.id,
      address: a.address,
      serviceId,
    });
    if (done) return list(server.id);
    showHelp(server);
  }

  async function release(a: Address, all: Address[], server: Server) {
    const sure = await confirm(ctx, {
      title: t("ui.ips.release_title", { address: a.address }),
      text: h(
        "div",
        { className: "ps-stack" },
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
    const body = h("div", { className: "ps-stack" }, skeleton(ctx));
    const title = h(
      "h2",
      { id: "ips-history" },
      t("ui.ips.history_title", { address }),
    );
    const dialog: HTMLDialogElement = h(
      "dialog",
      { className: "ps-wide", "aria-labelledby": title.id },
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
            [
              t("ui.ips.col.had"),
              t("ui.ips.col.from"),
              t("ui.ips.col.to"),
              t("ui.ips.col.server"),
            ],
            rows.map((r) => [
              whose(ctx, r.owner, r.teamName, r.appName),
              when(ctx, r.assignedAt),
              r.releasedAt
                ? when(ctx, r.releasedAt)
                : badge(t("ui.ips.still"), "good"),
              r.serverName ?? t("ui.ips.server_gone"),
            ]),
          )
        : empty(t("ui.ips.history_empty")),
      h("p", { className: "muted" }, t("ui.ips.history_help")),
    );
  }

  return list(ui.query.server);
}
