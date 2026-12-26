import {
  badge,
  button,
  confirm,
  type Ctx,
  empty,
  h,
  notice,
  skeleton,
  table,
} from "../shared/kit";
import type { LimitName } from "../shared/types";
import type { ServerRow } from "../staff/servers";
import { amount } from "./products";

const RESOURCES: ["cpuMillis" | "memoryMb" | "diskGb", LimitName][] = [
  ["cpuMillis", "cpu_millis"],
  ["memoryMb", "memory_mb"],
  ["diskGb", "disk_gb"],
];

export function render(ctx: Ctx) {
  const { root, t, call } = ctx;

  async function list() {
    root.replaceChildren(skeleton(ctx));
    const got = await call("servers.list", {});
    if (!got) return root.replaceChildren(button(t("ui.common.retry"), list));
    root.replaceChildren(
      ...(got.value.length
        ? [
            h("p", { className: "muted" }, t("ui.servers.help")),
            h("div", { className: "ps-cards" }, ...got.value.map(card)),
          ]
        : [empty(t("ui.servers.empty"))]),
    );
  }

  const free = (s: ServerRow, key: (typeof RESOURCES)[number]) => {
    if (!s.room) return t("ui.servers.unknown");
    const n = s.room[key[0]];
    return n < 0
      ? badge(t("ui.servers.over", { amount: amount(ctx, key[1], -n) }), "warn")
      : amount(ctx, key[1], n);
  };

  const card = (s: ServerRow) => {
    // Only a server that shares them needs somebody to accept it.
    const refused = s.sharedUserIds === true && !s.accepted;
    return h(
      "section",
      { className: "card" },
      h(
        "div",
        { className: "row" },
        h("h2", null, s.name),
        !s.online && badge(t("ui.servers.offline"), "bad"),
        s.sharedUserIds &&
          s.accepted &&
          badge(t("ui.servers.accepted"), "warn"),
        h(
          "span",
          { className: "muted" },
          t("ui.servers.services", { count: s.services }),
        ),
      ),
      table(
        t("ui.servers.table", { server: s.name }),
        ["", t("ui.servers.sold"), t("ui.servers.free")],
        RESOURCES.map((key) => [
          t(`ui.common.limit.${key[1]}`),
          amount(ctx, key[1], s.sold[key[0]]),
          free(s, key),
        ]),
      ),
      !s.room && notice(t("ui.servers.unknown_why"), "warn"),
      s.room &&
        RESOURCES.some(([key]) => s.room![key] < 0) &&
        notice(t("ui.servers.over_why"), "warn"),
      refused && notice(t("ui.servers.refused"), "warn"),
      s.sharedUserIds === null &&
        h("p", { className: "muted" }, t("ui.servers.unchecked")),
      refused &&
        s.mayAccept &&
        h(
          "div",
          null,
          button(t("ui.servers.accept"), () => accept(s, true)),
        ),
      s.sharedUserIds === true &&
        s.accepted &&
        s.mayAccept &&
        h(
          "div",
          null,
          button(t("ui.servers.unaccept"), () => accept(s, false)),
        ),
    );
  };

  async function accept(s: ServerRow, accepted: boolean) {
    const sure = await confirm(ctx, {
      title: t(accepted ? "ui.servers.accept_title" : "ui.servers.stop_title", {
        server: s.name,
      }),
      text: h(
        "div",
        { className: "ps-stack" },
        ...(accepted
          ? ["ui.servers.accept_what", "ui.servers.accept_risk"]
          : ["ui.servers.stop_what"]
        ).map((key) => h("p", null, t(key))),
      ),
      action: t(accepted ? "ui.servers.accept" : "ui.servers.unaccept"),
    });
    if (
      sure &&
      (await call("servers.accept", { serverId: s.serverId, accepted }))
    )
      await list();
  }

  return list();
}
