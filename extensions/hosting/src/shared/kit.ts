import type { UI } from "@deplocloud/sdk/ui";
import type { Functions } from "../worker";
import { type SketchName, sketchOf } from "./art";
import type { IconName } from "./icons";
import { icon, s } from "./iso";
import type { Page } from "./types";

type Value<F> = F extends (...args: never[]) => Promise<infer R>
  ? Extract<R, { ok: true }> extends { value: infer V }
    ? V
    : never
  : never;

/** What a page gets to draw itself with. */
export interface Ctx {
  ui: UI;
  /** The page's own box: put everything in it. */
  root: HTMLElement;
  /** Beside the title of the page: what the page is for. A view of its own empties it. */
  actions: HTMLElement;
  /** The text of a key, with `{brand}` already known. */
  t(key: string, vars?: Record<string, string | number>): string;
  /** Null when it was refused: the refusal is already on the page. */
  call<F extends keyof Functions>(
    fn: F,
    input: Parameters<Functions[F]>[0],
  ): Promise<{ value: Value<Functions[F]> } | null>;
}

type Child = Node | string | number | null | undefined | false;
type Props<E> = {
  [
    K in keyof E as K extends "innerHTML" | "outerHTML" | "style" ? never : K
  ]?: E[K];
} & Record<`aria-${string}` | `data-${string}`, string>;

/** An element. Its children are nodes or text, never HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Props<HTMLElementTagNameMap[K]>> | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (node instanceof HTMLImageElement) node.draggable = false;
  for (const [name, value] of Object.entries(props ?? {}))
    if (/^(aria|data)-/.test(name)) node.setAttribute(name, value as string);
    else (node as unknown as Record<string, unknown>)[name] = value;
  node.append(
    ...children
      .filter((c) => c !== null && c !== undefined && c !== false)
      .map((c) => (c instanceof Node ? c : String(c))),
  );
  return node;
}

/**
 * On a phone each row is a card, and each value has its column's name beside it.
 * The roles are written out because a table drawn as cards loses its own.
 */
export const table = (
  caption: string,
  columns: string[],
  rows: Child[][],
): HTMLElement =>
  h(
    "div",
    { className: "table", role: "region", ariaLabel: caption, tabIndex: 0 },
    h(
      "table",
      { role: "table" },
      h("caption", { className: "hidden" }, caption),
      h(
        "thead",
        { role: "rowgroup" },
        h(
          "tr",
          { role: "row" },
          ...columns.map((c) =>
            h("th", { scope: "col", role: "columnheader" }, c),
          ),
        ),
      ),
      h(
        "tbody",
        { role: "rowgroup" },
        ...rows.map((r) =>
          h(
            "tr",
            { role: "row" },
            ...r.map((c, i) =>
              h(
                "td",
                {
                  role: "cell",
                  ...(columns[i] ? { "data-label": columns[i] } : {}),
                },
                c,
              ),
            ),
          ),
        ),
      ),
    ),
  );

/** Disabled while `run` works. The arrow of a way on stands after its words. */
export function button(
  label: string,
  run: () => unknown,
  look: "" | "primary" | "danger" | "ghost" = "",
  mark?: IconName,
): HTMLButtonElement {
  const after = mark === "arrow-right" || mark === "chevron-right";
  const node = h(
    "button",
    { type: "button", className: look },
    mark && !after && icon(mark),
    label,
    after && icon(mark),
  );
  node.onclick = async () => {
    node.disabled = true;
    try {
      await run();
    } finally {
      node.disabled = false;
    }
  };
  return node;
}

/** Nothing when there is only one page. */
export const pager = (
  { t }: Ctx,
  { page, more }: Page<unknown>,
  go: (page: number) => unknown,
): HTMLElement | null => {
  if (!page && !more) return null;
  const previous = button(
    t("ui.common.previous"),
    () => go(page - 1),
    "ghost",
    "arrow-left",
  );
  const next = button(
    t("ui.common.next"),
    () => go(page + 1),
    "ghost",
    "arrow-right",
  );
  previous.disabled = page === 0;
  next.disabled = !more;
  return h(
    "nav",
    { className: "row pager" },
    previous,
    h("span", { className: "muted" }, t("ui.common.page", { page: page + 1 })),
    next,
  );
};

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
let ids = 0;

/** The words an "i" keeps until somebody asks. They stay in the page, for a screen reader to find. */
export function tip(id: string, text: Child, label: string): HTMLElement {
  const bubble = h("span", { id, className: "bubble", role: "tooltip" }, text);
  const open = h(
    "button",
    { type: "button", ariaLabel: label },
    icon("info", 14),
  );
  const node = h("span", { className: "tip" }, open, bubble);
  // Fixed, and kept inside the frame: a card or a dialog would cut it.
  const place = () => {
    const at = open.getBoundingClientRect();
    const [w, tall] = [bubble.offsetWidth, bubble.offsetHeight];
    const left = Math.min(
      Math.max(8, at.left + at.width / 2 - w / 2),
      innerWidth - w - 8,
    );
    const above = at.top - tall - 6;
    bubble.style.left = `${left}px`;
    bubble.style.top = `${above < 8 ? at.bottom + 6 : above}px`;
  };
  node.onpointerenter = place;
  open.onfocus = place;
  node.onkeydown = (e) => {
    if (e.key === "Escape") open.blur();
  };
  return node;
}

/** `name` is the `field` of a refusal: its text shows under this control. */
export function field(
  label: string,
  control: Control,
  { hint, name }: { hint?: string; name?: string } = {},
): HTMLElement {
  control.id ||= `f${++ids}`;
  const under = `${control.id}-hint`;
  if (hint) control.setAttribute("aria-describedby", under);
  return h(
    "div",
    { className: "field", ...(name ? { "data-field": name } : {}) },
    h(
      "div",
      { className: "label" },
      h("label", { htmlFor: control.id }, label),
      hint && tip(under, hint, label),
    ),
    control,
  );
}

/** Values side by side to pick one from, each with its own picture. */
export function choices<V extends string>(
  label: string,
  options: readonly {
    value: V;
    label: string;
    text?: string;
    mark?: Node;
    disabled?: boolean;
  }[],
  value: V | null,
  onPick: (value: V) => unknown,
  name: string,
): HTMLElement {
  const group = `f${++ids}`;
  return h(
    "div",
    {
      className: "choices",
      role: "radiogroup",
      ariaLabel: label,
      "data-field": name,
    },
    ...options.map((o) => {
      const input = h("input", {
        type: "radio",
        name: group,
        value: o.value,
        checked: o.value === value,
        disabled: !!o.disabled,
      });
      input.onchange = () => onPick(input.value as V);
      return h(
        "label",
        { className: "choice" },
        input,
        o.mark,
        h(
          "span",
          null,
          h("strong", null, o.label),
          o.text && h("span", { className: "muted" }, o.text),
        ),
      );
    }),
  );
}

/** Two or three views of the same thing. All are there: what is being written in one stays. */
export function tabs(
  items: { label: string; node: HTMLElement }[],
): HTMLElement {
  const show = (at: number) =>
    items.forEach(({ node }, i) => {
      node.hidden = i !== at;
      buttons[i].setAttribute("aria-selected", String(i === at));
    });
  const buttons = items.map(({ label, node }, i) => {
    node.role = "tabpanel";
    node.classList.add("pane");
    node.ariaLabel = label;
    const open = h(
      "button",
      { type: "button", role: "tab", className: "tab" },
      label,
    );
    open.onclick = () => show(i);
    return open;
  });
  show(0);
  return h(
    "div",
    { className: "stack wide" },
    h("div", { className: "tabs", role: "tablist" }, ...buttons),
    ...items.map((i) => i.node),
  );
}

export interface Stage {
  label: string;
  done: boolean;
  /** What was decided there, in a word or two: it stands beside the name. */
  said?: string | null;
  /** It can be opened from here. */
  open?: boolean;
}

/** Something done in steps, from above to below: what is done says what was decided, and only the one at hand is open. */
export const route = (
  steps: Stage[],
  at: number,
  here: Child[],
  go?: (step: number) => unknown,
): HTMLElement =>
  h(
    "ol",
    { className: "route" },
    ...steps.map((step, i) => {
      const now = i === at;
      const dot = h(
        "span",
        { className: "dot", "aria-hidden": "true" },
        step.done && !now ? icon("check", 12) : String(i + 1),
      );
      const name = h(
        go && step.open ? "button" : "span",
        go && step.open
          ? { type: "button", className: "link", onclick: () => go(i) }
          : null,
        step.label,
      );
      const item = h(
        "li",
        {
          className: [step.done && "done", now && "now"]
            .filter(Boolean)
            .join(" "),
        },
        dot,
        now
          ? h("div", { className: "step" }, ...here)
          : h(
              "div",
              { className: "row" },
              name,
              step.said && h("span", { className: "muted said" }, step.said),
            ),
      );
      if (now) item.setAttribute("aria-current", "step");
      return item;
    }),
  );

/** One step of something done in steps: the way on one side, and beside it what comes out of it, drawn. */
export const wizard = (w: {
  art: Node;
  /** What is being done, all the steps together. */
  name?: string;
  steps?: Stage[];
  at?: number;
  go?: (step: number) => unknown;
  title: string;
  text?: Child;
  body?: Child[];
  /** On the left the way back, on the right the way on. */
  back?: Child;
  on: Child[];
}): HTMLElement => {
  const step = [
    h(
      "div",
      { className: "says" },
      h("h2", { tabIndex: -1 }, w.title),
      w.text && h("p", { className: "muted" }, w.text),
    ),
    ...(w.body ?? []),
    h("div", { className: "row acts" }, ...w.on, w.back),
  ];
  return h(
    "section",
    { className: `wizard inside${w.steps ? " split" : ""}` },
    w.steps
      ? h(
          "div",
          { className: "stack wide" },
          w.name && h("p", { className: "name" }, w.name),
          route(w.steps, w.at ?? 0, step, w.go),
        )
      : h("div", { className: "step" }, ...step),
    h("div", { className: "view" }, w.art),
  );
};

/** What a page is about on one side, and beside it what goes with it: a drawing, a few facts. */
export const split = (main: Child[], side: Child[]) =>
  h(
    "div",
    { className: "split" },
    h("div", { className: "stack wide" }, ...main),
    h("aside", { className: "view" }, ...side),
  );

/** A part of a page: a title, and under it what it is about. No box around it. */
export const part = (title: Child, ...children: Child[]) =>
  h(
    "section",
    { className: "part" },
    typeof title === "string" ? h("h3", null, title) : title,
    ...children,
  );

/** The head of a view inside a page: the way back, what it is, and what can be done with it. */
export const head = (
  { t }: Ctx,
  title: string,
  o: {
    back?: () => unknown;
    beside?: Child[];
    sub?: Child;
    actions?: Child[];
  } = {},
): HTMLElement =>
  h(
    "header",
    { className: "head inside" },
    o.back && button(t("ui.common.back"), o.back, "ghost", "arrow-left"),
    h(
      "div",
      { className: "row between" },
      h(
        "div",
        null,
        h(
          "div",
          { className: "row" },
          h("h2", { tabIndex: -1 }, title),
          ...(o.beside ?? []),
        ),
        o.sub && h("p", { className: "muted" }, o.sub),
      ),
      !!o.actions?.some(Boolean) &&
        h("div", { className: "row" }, ...o.actions),
    ),
  );

/** How much of `whole` is taken. Its words are beside it. */
export const meter = (part: number, whole: number, tone: Tone = "") => {
  const full = whole > 0 ? Math.min(100, (part / whole) * 100) : 0;
  return s(
    "svg",
    { class: `meter ${tone}`, "aria-hidden": "true" },
    s("rect", { width: "100%", height: "100%" }),
    s("rect", {
      class: "part",
      width: `${part > 0 ? Math.max(full, 1.5) : 0}%`,
      height: "100%",
      rx: 3,
    }),
  );
};

/** A quantity: its name, how much, and under them how full it is. */
export const gauge = (label: string, value: Child, under?: Child) =>
  h(
    "div",
    { className: "gauge" },
    h("div", { className: "muted" }, label),
    h("div", null, value),
    typeof under === "string"
      ? h("p", { className: "muted small" }, under)
      : under,
  );

/** Two letters for who has no picture. */
export const initials = (name: string) =>
  h(
    "span",
    { className: "initials", "aria-hidden": "true" },
    name
      .split(/\s+/)
      .map((w) => [...w][0] ?? "")
      .slice(0, 2)
      .join("")
      .toUpperCase(),
  );

/**
 * The one place a page saves from: it comes when something in `box` changed and goes when it is kept.
 * `save` says whether it was kept.
 */
export function saveBar(
  { t }: Ctx,
  box: HTMLElement,
  save: () => Promise<boolean>,
  undo: () => unknown,
  changed: () => boolean = () => true,
): HTMLElement {
  const keep = button(
    t("ui.common.save"),
    async () => {
      if (await save()) look();
    },
    "primary",
  );
  const node = h(
    "div",
    { className: "savebar", role: "region", ariaLabel: t("ui.common.unsaved") },
    h("span", null, t("ui.common.unsaved")),
    button(
      t("ui.common.discard"),
      () => {
        undo();
        look();
      },
      "ghost",
    ),
    keep,
  );
  node.hidden = true;
  const look = () => {
    node.hidden = !changed();
  };
  box.addEventListener("input", look);
  box.addEventListener("change", look);
  return node;
}

/** Said once, and gone by itself. */
export function toast(text: string) {
  document.querySelector(".toast")?.remove();
  const node = h(
    "div",
    { className: "toast", role: "status" },
    icon("check"),
    text,
  );
  document.body.append(node);
  setTimeout(() => node.remove(), 4_000);
}

export function select<V extends string>(
  options: readonly { value: V; label: string; disabled?: boolean }[],
  value: V,
  onChange?: (value: V) => unknown,
): HTMLSelectElement {
  const node = h(
    "select",
    null,
    ...options.map((o) =>
      h(
        "option",
        {
          value: o.value,
          disabled: !!o.disabled,
          selected: o.value === value,
        },
        o.label,
      ),
    ),
  );
  node.onchange = () => onChange?.(node.value as V);
  return node;
}

/** True only when the person presses `action`. The frame has no window.confirm. */
export const confirm = (
  { t }: Ctx,
  ask: {
    title: string;
    text: Child;
    action: string;
    danger?: boolean;
  },
): Promise<boolean> =>
  new Promise((resolve) => {
    let yes = false;
    const title = h("h2", { id: `f${++ids}` }, ask.title);
    const dialog: HTMLDialogElement = h(
      "dialog",
      { "aria-labelledby": title.id },
      title,
      h("div", null, ask.text),
      h(
        "div",
        { className: "row end" },
        button(t("ui.common.cancel"), () => dialog.close()),
        button(
          ask.action,
          () => {
            yes = true;
            dialog.close();
          },
          ask.danger ? "danger" : "primary",
        ),
      ),
    );
    dialog.onclose = () => {
      dialog.remove();
      resolve(yes);
    };
    document.body.append(dialog);
    dialog.showModal();
  });

export type Tone = "" | "good" | "warn" | "bad";

export const badge = (text: string, tone: Tone = "") =>
  h("span", { className: `badge ${tone}` }, text);

const SIGNS: Record<Tone, IconName> = {
  "": "info",
  good: "circle-check",
  warn: "triangle-exclamation-point",
  bad: "circle-x",
};
export const notice = (text: Child, tone: Tone = "") =>
  h(
    "div",
    { className: `notice ${tone}` },
    icon(SIGNS[tone]),
    h("div", null, text),
  );

/** A place with nothing in it yet, and what will bring something. */
export const empty = (
  art: SketchName,
  title: string,
  text?: string | null,
  ...actions: Child[]
) =>
  h(
    "div",
    { className: "empty" },
    sketchOf(art),
    h(
      "div",
      null,
      h("strong", null, title),
      text && h("p", { className: "muted" }, text),
    ),
    ...actions,
  );

/** The place of what is still loading. */
export const skeleton = ({ t }: Ctx, rows = 3) =>
  h(
    "div",
    {
      className: "skeleton",
      role: "status",
      ariaLabel: t("ui.common.loading"),
    },
    ...Array.from({ length: rows }, () => h("div")),
  );

/** Text to take away. The frame has no clipboard API, only the copy of what is selected. */
export function copyField(
  { t }: Ctx,
  label: string,
  value: string,
): HTMLElement {
  const input = h("input", { value, readOnly: true, className: "mono" });
  input.onfocus = () => input.select();
  const copy = h("button", { type: "button" }, t("ui.common.copy"));
  copy.onclick = () => {
    input.select();
    if (!document.execCommand("copy")) return;
    copy.textContent = t("ui.common.copied");
    setTimeout(() => (copy.textContent = t("ui.common.copy")), 2_000);
  };
  const node = field(label, input);
  node.append(copy);
  node.classList.add("copy");
  return node;
}

/** A date in the person's language and time zone; "Never" without one. */
export const when = ({ ui, t }: Ctx, iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(ui.lang, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : t("ui.common.never");
