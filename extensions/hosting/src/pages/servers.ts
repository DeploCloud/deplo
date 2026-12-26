import { rack } from "../shared/art";
import { serverBones } from "../shared/bones";
import { icon } from "../shared/flat";
import {
  badge,
  button,
  confirm,
  type Ctx,
  empty,
  gauge,
  h,
  meter,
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
  const { root, t, call, ui } = ctx;

  async function list(): Promise<void> {
    root.replaceChildren(serverBones(ctx));
    const got = await call("servers.list", {});
    if (!got)
      return root.replaceChildren(button(t("ui.common.retry"), () => list()));
    root.replaceChildren(
      got.value.length
        ? h("div", { className: "lines wide" }, ...got.value.map(line))
        : empty("servers", t("ui.servers.empty"), t("ui.servers.empty_text")),
    );
  }

  const resource = (
    s: ServerRow,
    left: NonNullable<ServerRow["room"]>,
    [key, limit]: (typeof RESOURCES)[number],
  ) => {
    const [sold, room] = [s.sold[key], left[key]];
    const node = gauge(
      t(`ui.common.limit.${limit}`),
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
    if (key === "cpuMillis" && s.vcpusPerCore !== null)
      node.append(
        h(
          "button",
          {
            type: "button",
            className: "link more small",
            onclick: () => ui.navigate("/settings"),
          },
          t("ui.servers.per_core", { count: s.vcpusPerCore }),
        ),
      );
    return node;
  };

  const line = (s: ServerRow) => {
    // Only a server that shares them needs somebody to accept it.
    const refused = s.sharedUserIds === true && !s.accepted;
    const why =
      (refused && t("ui.servers.refused")) ||
      (!s.room && t("ui.servers.unknown_why")) ||
      (s.room &&
        RESOURCES.some(([key]) => s.room![key] < 0) &&
        t("ui.servers.over_why"));
    // As sold as what is most sold of it.
    const sold =
      s.room &&
      Math.max(
        ...RESOURCES.map(([key]) =>
          s.sold[key]
            ? s.sold[key] / Math.max(s.sold[key] + s.room![key], 1)
            : 0,
        ),
      );
    return h(
      "section",
      { className: "server" },
      rack(sold, !s.online ? "off" : refused ? "refused" : "on"),
      h(
        "div",
        { className: "stack wide" },
        h(
          "div",
          { className: "row between" },
          h(
            "div",
            null,
            h(
              "div",
              { className: "row" },
              h("h2", null, s.name),
              !s.online && badge(t("ui.servers.offline"), "bad"),
            ),
            h(
              "p",
              { className: "muted" },
              t("ui.servers.services", { count: s.services }),
            ),
          ),
          s.sharedUserIds === true &&
            s.mayAccept &&
            button(
              t(s.accepted ? "ui.servers.unaccept" : "ui.servers.accept"),
              () => accept(s, !s.accepted),
              s.accepted ? "ghost" : "",
            ),
        ),
        s.room &&
          h(
            "div",
            { className: "gauges" },
            ...RESOURCES.map((r) => resource(s, s.room!, r)),
          ),
        why &&
          h(
            "p",
            { className: "row nowrap warn" },
            icon("triangle-exclamation-point"),
            why,
          ),
        s.sharedUserIds === null &&
          h("p", { className: "muted small" }, t("ui.servers.unchecked")),
        s.accepted &&
          s.sharedUserIds === true &&
          h("p", { className: "muted small" }, t("ui.servers.accepted")),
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
