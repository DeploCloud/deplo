import { icon } from "../shared/iso";
import {
  badge,
  button,
  confirm,
  type Ctx,
  empty,
  gauge,
  h,
  meter,
  notice,
  skeleton,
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

  async function list(): Promise<void> {
    root.replaceChildren(skeleton(ctx));
    const got = await call("servers.list", {});
    if (!got)
      return root.replaceChildren(button(t("ui.common.retry"), () => list()));
    root.replaceChildren(
      got.value.length
        ? h("div", { className: "tiles" }, ...got.value.map(card))
        : empty("servers", t("ui.servers.empty"), t("ui.servers.empty_text")),
    );
  }

  const resource = (s: ServerRow, [key, limit]: (typeof RESOURCES)[number]) => {
    const label = t(`ui.common.limit.${limit}`);
    if (!s.room) return gauge(label, t("ui.servers.unknown"));
    const [sold, room] = [s.sold[key], s.room[key]];
    return gauge(
      label,
      room < 0
        ? badge(
            t("ui.servers.over", { amount: amount(ctx, limit, -room) }),
            "warn",
          )
        : t("ui.servers.amounts", {
            free: amount(ctx, limit, room),
            sold: amount(ctx, limit, sold),
          }),
      meter(sold, sold + Math.max(room, 0), room < 0 ? "bad" : ""),
    );
  };

  const card = (s: ServerRow) => {
    // Only a server that shares them needs somebody to accept it.
    const refused = s.sharedUserIds === true && !s.accepted;
    const why =
      (refused && t("ui.servers.refused")) ||
      (!s.room && t("ui.servers.unknown_why")) ||
      (s.room &&
        RESOURCES.some(([key]) => s.room![key] < 0) &&
        t("ui.servers.over_why"));
    return h(
      "section",
      { className: "card" },
      h(
        "div",
        { className: "who" },
        h("span", { className: "tile" }, icon("server")),
        h(
          "div",
          { className: "grow" },
          h("h2", null, s.name),
          h(
            "p",
            { className: "muted small" },
            t("ui.servers.services", { count: s.services }),
          ),
        ),
        !s.online && badge(t("ui.servers.offline"), "bad"),
      ),
      ...RESOURCES.map((r) => resource(s, r)),
      why && notice(why, "warn"),
      s.sharedUserIds === null &&
        h("p", { className: "muted small" }, t("ui.servers.unchecked")),
      s.sharedUserIds === true &&
        (s.accepted || s.mayAccept) &&
        h(
          "div",
          { className: "row between" },
          s.accepted &&
            h("span", { className: "muted small" }, t("ui.servers.accepted")),
          s.mayAccept &&
            button(
              t(s.accepted ? "ui.servers.unaccept" : "ui.servers.accept"),
              () => accept(s, !s.accepted),
              s.accepted ? "ghost" : "",
            ),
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
        { className: "stack" },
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
