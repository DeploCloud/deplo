import type { UI } from "@deplocloud/sdk/ui";
import type { Functions } from "../worker";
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

/** Disabled while `run` works. */
export function button(
  label: string,
  run: () => unknown,
  look: "" | "primary" | "danger" = "",
): HTMLButtonElement {
  const node = h("button", { type: "button", className: look }, label);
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
  const previous = button(t("ui.common.previous"), () => go(page - 1));
  const next = button(t("ui.common.next"), () => go(page + 1));
  previous.disabled = page === 0;
  next.disabled = !more;
  return h(
    "nav",
    { className: "row" },
    previous,
    h("span", { className: "muted" }, t("ui.common.page", { page: page + 1 })),
    next,
  );
};

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
let ids = 0;

/** `name` is the `field` of a refusal: its text shows under this control. */
export function field(
  label: string,
  control: Control,
  { hint, name }: { hint?: string; name?: string } = {},
): HTMLElement {
  control.id ||= `f${++ids}`;
  const under = `${control.id}-hint`;
  control.setAttribute("aria-describedby", under);
  return h(
    "div",
    { className: "field", ...(name ? { "data-field": name } : {}) },
    h("label", { htmlFor: control.id }, label),
    control,
    h("p", { id: under, className: "muted" }, hint),
  );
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

export const notice = (text: Child, tone: Tone = "") =>
  h("div", { className: `notice ${tone}` }, text);

export const empty = (text: string, ...actions: Child[]) =>
  h("div", { className: "empty" }, h("p", null, text), ...actions);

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
