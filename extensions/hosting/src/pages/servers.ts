import { serverBones } from "../shared/bones";
import { icon, range } from "../shared/flat";
import type { IconName } from "../shared/icons";
import { badge, button, confirm, type Ctx, empty, h } from "../shared/kit";
import type { LimitName } from "../shared/types";
import type { ServerRow } from "../staff/servers";
import { amount } from "./products";

const RESOURCES: ["cpuMillis" | "memoryMb" | "diskGb", LimitName, IconName][] =
  [
    ["cpuMillis", "cpu_millis", "cpu"],
    ["memoryMb", "memory_mb", "memory-stick"],
    ["diskGb", "disk_gb", "hard-drive"],
  ];
const PARTS = 24;

/** How much is sold, in parts of a whole: what is sold at all fills one. */
const parts = (sold: number, whole: number, over: boolean) => {
  const full =
    sold > 0 ? Math.max(1, Math.round((sold / Math.max(whole, 1)) * PARTS)) : 0;
  return h(
    "div",
    { className: `parts ${over ? "over" : ""}`, "aria-hidden": "true" },
    ...range(PARTS).map((i) => h("i", { className: i < full ? "full" : "" })),
  );
};

export function render(ctx: Ctx) {
  const { root, t, call, ui } = ctx;

  async function list(): Promise<void> {
    root.replaceChildren(serverBones(ctx));
    const got = await call("servers.list", {});
    if (!got)
      return root.replaceChildren(button(t("ui.common.retry"), () => list()));
    root.replaceChildren(
      got.value.length
        ? h("div", { className: "stack wide" }, ...got.value.map(server))
        : empty("servers", t("ui.servers.empty"), t("ui.servers.empty_text")),
    );
  }

  const resource = (
    s: ServerRow,
    left: NonNullable<ServerRow["room"]>,
    [key, limit, sign]: (typeof RESOURCES)[number],
  ) => {
    const [sold, room] = [s.sold[key], left[key]];
    const over = room < 0;
    return h(
      "div",
      { className: "resource" },
      h(
        "div",
        { className: "row muted" },
        icon(sign),
        t(`ui.common.limit.${limit}`),
      ),
      h(
        "p",
        { className: over ? "figure over" : "figure" },
        h("strong", null, amount(ctx, limit, Math.abs(room))),
        " ",
        t(over ? "ui.servers.over" : "ui.servers.to_sell"),
      ),
      parts(sold, sold + Math.max(room, 0), over),
      h(
        "div",
        { className: "row between muted small" },
        t("ui.servers.sold", { sold: amount(ctx, limit, sold) }),
        key === "cpuMillis" &&
          s.vcpusPerCore !== null &&
          h(
            "button",
            {
              type: "button",
              className: "link more small",
              onclick: () => ui.navigate("/settings"),
            },
            t("ui.servers.per_core", { count: s.vcpusPerCore }),
          ),
      ),
    );
  };

  const server = (s: ServerRow) => {
    // Only a server that shares them needs somebody to accept it.
    const shares = s.sharedUserIds === true;
    const refused = shares && !s.accepted;
    const over = !!s.room && RESOURCES.some(([key]) => s.room![key] < 0);
    const said: [string, "warn" | ""][] = [
      ...(refused ? [["refused", "warn"] as const] : []),
      ...(s.room ? [] : [["unknown_why", "warn"] as const]),
      ...(over ? [["over_why", "warn"] as const] : []),
      ...(s.sharedUserIds === null ? [["unchecked", ""] as const] : []),
      ...(shares && s.accepted ? [["accepted", ""] as const] : []),
    ].map(([key, tone]) => [t(`ui.servers.${key}`), tone]);
    const look = !s.online ? "off" : refused || over ? "refused" : "on";
    return h(
      "section",
      { className: "panel" },
      h(
        "div",
        { className: "row between" },
        h(
          "div",
          { className: "who" },
          h("span", { className: `tile light ${look}` }, icon("server")),
          h(
            "div",
            null,
            h("h2", null, s.name),
            h(
              "p",
              { className: "muted small" },
              t("ui.servers.services", { count: s.services }),
            ),
          ),
        ),
        h(
          "div",
          { className: "row" },
          !s.online && badge(t("ui.servers.offline"), "bad"),
          shares &&
            s.mayAccept &&
            button(
              t(s.accepted ? "ui.servers.unaccept" : "ui.servers.accept"),
              () => accept(s, !s.accepted),
              s.accepted ? "ghost" : "",
            ),
        ),
      ),
      s.room &&
        h(
          "div",
          { className: "resources" },
          ...RESOURCES.map((r) => resource(s, s.room!, r)),
        ),
      ...said.map(([text, tone]) =>
        h(
          "p",
          { className: `row nowrap ${tone || "muted"}` },
          icon(tone ? "triangle-exclamation-point" : "info"),
          text,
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
