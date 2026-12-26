import {
  button,
  confirm,
  type Ctx,
  empty,
  field,
  h,
  notice,
  pager,
  skeleton,
  table,
  when,
} from "../shared/kit";
import type { StaffActionRow } from "../shared/types";
import { type AllSettings, type Editable, RANGES } from "../staff/settings";
import { onEnter, sayOr } from "./integrations";

const GROUPS: [string, (keyof Editable)[]][] = [
  ["orders", ["maxWaitMinutes", "graceDays"]],
  ["servers", ["cpuOvercommit"]],
  [
    "logs",
    [
      "requestLogMonths",
      "staffLogMonths",
      "connectionLogDays",
      "accessLogDays",
    ],
  ],
];

export async function render(ctx: Ctx) {
  const { root, t, call } = ctx;
  const form = h("div", { className: "stack" }, skeleton(ctx, 4));
  const log = h("section", { className: "stack" });
  root.append(form, log);

  async function load() {
    const got = await call("settings.read", {});
    form.replaceChildren(
      ...(got ? drawn(got.value) : [button(t("ui.common.retry"), load)]),
    );
  }

  function drawn(now: AllSettings): Node[] {
    const inputs = {} as Record<keyof Editable, HTMLInputElement>;
    const groups = GROUPS.map(([group, names]) =>
      h(
        "section",
        { className: "card" },
        h("h2", null, t(`ui.settings.group.${group}`)),
        ...names.map((name) => {
          const [from, to] = RANGES[name];
          inputs[name] = h("input", {
            type: "number",
            className: "short",
            min: String(from),
            max: String(to),
            step: name === "cpuOvercommit" ? "0.1" : "1",
            value: String(now[name]),
          });
          return field(t(`ui.settings.field.${name}.label`), inputs[name], {
            name,
            hint: t(`ui.settings.field.${name}.hint`),
          });
        }),
      ),
    );
    const said = h("span", { role: "status", className: "muted" });
    const later = h("div", { role: "status" });
    const save = button(
      t("ui.common.save"),
      async () => {
        said.textContent = "";
        later.replaceChildren();
        // Only what changed: somebody else may be changing the rest.
        const changed = Object.fromEntries(
          Object.entries(inputs)
            .filter(([n, i]) => i.value !== String(now[n as keyof Editable]))
            .map(([n, i]) => [n, i.valueAsNumber]),
        );
        if (
          changed.graceDays === 0 &&
          !(await confirm(ctx, {
            title: t("ui.settings.no_grace"),
            text: t("ui.settings.no_grace_text"),
            action: t("ui.settings.no_grace_action"),
          }))
        )
          return;
        const saved = await call("settings.save", changed);
        if (!saved) return;
        Object.assign(now, changed);
        const { notApplied } = saved.value;
        if (notApplied.length)
          later.replaceChildren(
            notice(
              t("ui.settings.not_applied", { names: notApplied.join(", ") }),
              "warn",
            ),
          );
        else said.textContent = t("ui.common.saved");
        await staff(0);
      },
      "primary",
    );
    for (const g of groups) onEnter(g, save);
    return [
      ...groups,
      later,
      h("div", { className: "row end" }, said, save),
      ...(now.skipped.length ? [skipped(now.skipped)] : []),
    ];
  }

  function skipped(steps: string[]) {
    let left = steps.length;
    const card = h(
      "section",
      { className: "card" },
      h("h2", null, t("ui.settings.skipped")),
      ...steps.map((step) => {
        const row = h(
          "div",
          { className: "row between" },
          t(`ui.overview.step.${step}.title`),
          button(t("ui.overview.unskip"), async () => {
            const input = { step: step as never, skipped: false };
            if (!(await call("overview.skip", input))) return;
            // The numbers above may be half written: only this goes.
            (--left ? row : card).remove();
          }),
        );
        return row;
      }),
    );
    return card;
  }

  const known = (key: string, otherwise: string) => sayOr(t, key, otherwise);
  function said({ action, target, detail }: StaffActionRow) {
    if (action === "overview.skip")
      return [
        known(`ui.overview.step.${target}.title`, target ?? ""),
        detail === "skipped"
          ? t("ui.overview.state.skipped")
          : t("ui.overview.state.todo"),
      ];
    if (action === "settings.save")
      return [
        target,
        (detail ?? "").replace(/\w+(?=: )/g, (n) =>
          known(`ui.settings.field.${n}.label`, n),
        ),
      ];
    if (action.endsWith(".lifecycle"))
      return [target, known(`ui.common.op.${detail}`, detail ?? "")];
    return [target, detail];
  }

  async function staff(page: number) {
    const got = await call("settings.staff_actions", { page });
    if (!got) return;
    const { rows } = got.value;
    log.replaceChildren(
      h("h2", null, t("ui.settings.log")),
      rows.length
        ? table(
            t("ui.settings.log"),
            ["when", "who", "what", "about", "detail"].map((c) =>
              t(`ui.settings.column.${c}`),
            ),
            rows.map((r) => [
              when(ctx, r.at),
              r.user_name ?? "-",
              known(`ui.settings.action.${r.action}`, r.action),
              ...said(r).map((text) => text || "-"),
            ]),
          )
        : empty(t("ui.settings.log_none")),
      pager(ctx, got.value, staff) ?? "",
    );
  }

  await Promise.all([load(), staff(0)]);
}
