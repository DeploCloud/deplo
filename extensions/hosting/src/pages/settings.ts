import { settingBones, tableBones } from "../shared/bones";
import {
  button,
  confirm,
  type Ctx,
  empty,
  field,
  h,
  initials,
  notice,
  pager,
  part,
  saveBar,
  table,
  tabs,
  toast,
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

const UNITS: Partial<Record<keyof Editable, string>> = {
  maxWaitMinutes: "minutes",
  graceDays: "days",
  requestLogMonths: "months",
  staffLogMonths: "months",
  connectionLogDays: "days",
  accessLogDays: "days",
};

export async function render(ctx: Ctx) {
  const { root, t, call } = ctx;
  const form = h(
    "div",
    { className: "stack wide aligned" },
    settingBones(
      ctx,
      GROUPS.map(([group, names]) => [
        t(`ui.settings.group.${group}`),
        names.length,
      ]),
    ),
  );
  const log = h("section", { className: "stack" });
  root.append(
    tabs([
      { label: t("ui.settings.general"), node: form },
      { label: t("ui.settings.log"), node: log },
    ]),
  );

  async function load() {
    const got = await call("settings.read", {});
    form.replaceChildren(
      ...(got ? drawn(got.value) : [button(t("ui.common.retry"), load)]),
    );
  }

  function drawn(now: AllSettings): Node[] {
    const inputs = {} as Record<keyof Editable, HTMLInputElement>;
    const setting = (name: keyof Editable) => {
      const [from, to] = RANGES[name];
      const input = h("input", {
        type: "number",
        className: "short",
        min: String(from),
        max: String(to),
        step: name === "cpuOvercommit" ? "0.1" : "1",
        value: String(now[name]),
      });
      inputs[name] = input;
      const row = field(t(`ui.settings.field.${name}.label`), input, {
        name,
        hint: t(`ui.settings.field.${name}.hint`),
      });
      const unit = UNITS[name];
      const value = h("div", { className: "unit" });
      input.replaceWith(value);
      value.append(
        input,
        h(
          "span",
          { className: "muted" },
          unit ? t(`ui.settings.unit.${unit}`) : "×",
        ),
      );
      return h("div", { className: "setting" }, row);
    };
    const groups = GROUPS.map(([group, names]) =>
      part(
        t(`ui.settings.group.${group}`),
        h("div", { className: "lines" }, ...names.map(setting)),
      ),
    );
    const later = h("div", { role: "status" });
    // Only what changed: somebody else may be changing the rest.
    const changed = () =>
      Object.fromEntries(
        Object.entries(inputs)
          .filter(([n, i]) => i.valueAsNumber !== now[n as keyof Editable])
          .map(([n, i]) => [n, i.valueAsNumber]),
      );
    async function save() {
      later.replaceChildren();
      const mine = changed();
      if (
        mine.graceDays === 0 &&
        !(await confirm(ctx, {
          title: t("ui.settings.no_grace"),
          text: t("ui.settings.no_grace_text"),
          action: t("ui.settings.no_grace_action"),
          danger: true,
        }))
      )
        return false;
      const saved = await call("settings.save", mine);
      if (!saved) return false;
      Object.assign(now, mine);
      const { notApplied } = saved.value;
      if (notApplied.length)
        later.replaceChildren(
          notice(
            t("ui.settings.not_applied", { names: notApplied.join(", ") }),
            "warn",
          ),
        );
      else toast(t("ui.common.saved"));
      await staff(0);
      return true;
    }
    const box = h("div", { className: "stack wide aligned" }, ...groups);
    const undo = () => {
      for (const [n, i] of Object.entries(inputs))
        i.value = String(now[n as keyof Editable]);
    };
    const bar = saveBar(
      ctx,
      box,
      save,
      undo,
      () => Object.keys(changed()).length > 0,
    );
    onEnter(box, bar.querySelector<HTMLButtonElement>("button.primary")!);
    return [
      box,
      later,
      ...(now.skipped.length ? [skipped(now.skipped)] : []),
      bar,
    ];
  }

  function skipped(steps: string[]) {
    let left = steps.length;
    const card = part(
      t("ui.settings.skipped"),
      h(
        "div",
        { className: "lines" },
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
      ),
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

  const columns = ["who", "what", "when"].map((c) =>
    t(`ui.settings.column.${c}`),
  );
  log.replaceChildren(tableBones(ctx, columns));

  async function staff(page: number) {
    const got = await call("settings.staff_actions", { page });
    if (!got) {
      if (log.querySelector(".skeleton"))
        log.replaceChildren(button(t("ui.common.retry"), () => staff(page)));
      return;
    }
    const { rows } = got.value;
    log.replaceChildren(
      rows.length
        ? table(
            t("ui.settings.log"),
            columns,
            rows.map((r) => [
              h(
                "div",
                { className: "who" },
                initials(r.user_name ?? "-"),
                h("span", null, r.user_name ?? "-"),
              ),
              h(
                "div",
                null,
                known(`ui.settings.action.${r.action}`, r.action),
                h(
                  "div",
                  { className: "muted small" },
                  said(r).filter(Boolean).join(" · "),
                ),
              ),
              when(ctx, r.at),
            ]),
          )
        : empty("log", t("ui.settings.log_none")),
      pager(ctx, got.value, staff) ?? "",
    );
  }

  await Promise.all([load(), staff(0)]);
}
