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
import type { IpList, Owner } from "../staff/ips";
import { picker } from "./products";

type Address = IpList["addresses"][number];

/** Whose a team or an App is; a team we never sold to is said by its name. */
export function whose(
  { t }: Ctx,
  owner: Owner | null,
  team: string | null,
  app: string | null,
): HTMLElement {
  const name = owner?.customer?.name;
  return h(
    "div",
    { className: "ps-holder" },
    h("div", null, name ?? team ?? t("ui.ips.no_name")),
    h(
      "div",
      { className: "muted" },
      owner?.service
        ? t("ui.ips.service", {
            product: owner.service.product_name,
            order: owner.service.order_id,
          })
        : !owner?.customer
          ? t("ui.ips.not_ours")
          : app,
    ),
  );
}

export function render(ctx: Ctx) {
  const { root, t, ui, call } = ctx;
  const history = h("div", { className: "ps-stack" });

  async function list(serverId?: string): Promise<void> {
    history.replaceChildren();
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
      value.addresses.length
        ? table(
            t("ui.ips.table", { server: server.name }),
            [
              t("ui.ips.col.address"),
              t("ui.ips.col.use"),
              t("ui.ips.col.holder"),
              "",
            ],
            value.addresses.map((a) => row(a, value, server)),
          )
        : empty(t("ui.ips.empty")),
      history,
    );
  }

  const row = (a: Address, all: IpList, server: IpList["servers"][number]) => [
    h(
      "div",
      null,
      h("div", { className: "mono ps-nowrap" }, a.address),
      !a.onServer && server.online && badge(t("ui.ips.not_on_server"), "warn"),
    ),
    a.holder || a.users ? t(`ui.common.ip.${a.kind}`) : kind(a, server.id),
    a.holder
      ? whose(ctx, a.owner, a.holder.teamName, a.holder.appName)
      : a.users
        ? t("ui.ips.users", { count: a.users })
        : a.kind === "dedicated"
          ? h("span", { className: "muted" }, t("ui.ips.free"))
          : "",
    h(
      "div",
      { className: "row ps-actions" },
      a.kind === "dedicated" &&
        !a.holder &&
        button(t("ui.ips.assign"), () => assign(a, all, server)),
      a.holder &&
        a.owner?.service &&
        button(t("ui.ips.release"), () => release(a, server.id)),
      a.holder &&
        !a.owner?.service &&
        button(t("ui.ips.open_server"), () =>
          ui.open(
            `/settings/servers/${encodeURIComponent(server.id)}?tab=network`,
          ),
        ),
      button(t("ui.ips.history"), () => showHistory(a.address)),
    ),
  ];

  function kind(a: Address, serverId: string) {
    const node = select<IpKind | "none">(
      [
        { value: "none", label: t("ui.ips.unused") },
        { value: "shared", label: t("ui.common.ip.shared") },
        { value: "dedicated", label: t("ui.common.ip.dedicated") },
      ],
      a.kind ?? "none",
      async (v) => {
        node.disabled = true;
        const done = await call("ips.set_kind", {
          serverId,
          address: a.address,
          kind: v === "none" ? null : v,
        });
        if (done) await list(serverId);
        else {
          node.value = a.kind ?? "none";
          node.disabled = false;
        }
      },
    );
    node.ariaLabel = t("ui.ips.use_of", { address: a.address });
    return node;
  }

  async function assign(a: Address, all: IpList, server: { id: string }) {
    let serviceId = "";
    const asked = confirm(ctx, {
      title: t("ui.ips.assign_title", { address: a.address }),
      text: h(
        "div",
        { className: "ps-stack" },
        ...(all.services.length
          ? [
              h("p", null, t("ui.ips.assign_text")),
              picker(
                ctx,
                t("ui.ips.to"),
                all.services.map((s) => ({
                  value: s.id,
                  label: `${s.customer}: ${t("ui.ips.service", {
                    product: s.product_name,
                    order: s.order_id,
                  })}`,
                })),
                "",
                (v) => {
                  serviceId = v;
                  go.disabled = !v;
                },
              ),
            ]
          : [h("p", null, t("ui.ips.no_service"))]),
      ),
      action: t("ui.ips.assign"),
    });
    // The dialog is open already: nothing to press until a service is picked.
    const go = document.querySelector<HTMLButtonElement>(
      "dialog[open] button.primary",
    )!;
    go.disabled = true;
    if (!(await asked)) return;
    const done = await call("ips.assign", {
      serverId: server.id,
      address: a.address,
      serviceId,
    });
    if (done) return list(server.id);
    history.replaceChildren(
      notice(
        h(
          "div",
          { className: "ps-stack" },
          h("p", null, t("ui.ips.assign_help")),
          h(
            "div",
            null,
            button(t("ui.ips.open_server"), () =>
              ui.open(
                `/settings/servers/${encodeURIComponent(server.id)}?tab=network`,
              ),
            ),
          ),
        ),
      ),
    );
  }

  async function release(a: Address, serverId: string) {
    const { customer, service } = a.owner!;
    const sure = await confirm(ctx, {
      title: t("ui.ips.release_title", { address: a.address }),
      text: t("ui.ips.release_text", {
        customer: customer?.name ?? a.holder!.teamName,
        address: a.address,
      }),
      action: t("ui.ips.release"),
      danger: true,
    });
    if (!sure) return;
    const done = await call("ips.release", {
      serviceId: service!.id,
      address: a.address,
    });
    if (done) await list(serverId);
  }

  async function showHistory(address: string) {
    history.replaceChildren(skeleton(ctx));
    const got = await call("ips.history", { address });
    if (!got) return history.replaceChildren();
    const { rows, cut } = got.value;
    history.replaceChildren(
      h("h2", { tabIndex: -1 }, t("ui.ips.history_title", { address })),
      ...(cut ? [notice(t("ui.ips.history_cut"), "warn")] : []),
      rows.length
        ? table(
            t("ui.ips.history_title", { address }),
            [
              t("ui.ips.col.holder"),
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
    history.querySelector("h2")?.focus();
  }

  return list(ui.query.server);
}
