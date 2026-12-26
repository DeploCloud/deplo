import { DeploError, defineUI, type UI } from "@deplocloud/sdk/ui";
import * as abuse from "./pages/abuse";
import * as customers from "./pages/customers";
import * as email from "./pages/email";
import * as integrations from "./pages/integrations";
import * as ips from "./pages/ips";
import * as overview from "./pages/overview";
import * as products from "./pages/products";
import * as servers from "./pages/servers";
import * as services from "./pages/services";
import * as settings from "./pages/settings";
import { type Ctx, h } from "./shared/kit";
import type { Result } from "./shared/types";

const pages: Record<string, { render(ctx: Ctx): unknown }> = {
  overview,
  customers,
  services,
  products,
  servers,
  ips,
  abuse,
  integrations,
  email,
  settings,
};

export function mount(ui: UI) {
  const name = location.hash.slice(2);
  const area = Object.hasOwn(pages, name) ? name : "overview";
  const t: Ctx["t"] = (key, vars) =>
    ui.t(key, { brand: ui.brand.name, ...vars });

  const failed = h("p", {
    className: "notice bad",
    role: "alert",
    hidden: true,
  });
  const root = h("main");
  const actions = h("div", { className: "row" });
  document.documentElement.lang = ui.lang;
  document.title = t(`ui.${area}.title`);
  document.body.append(
    h(
      "header",
      { className: "title" },
      h(
        "div",
        null,
        h("h1", null, t(`ui.${area}.title`)),
        h("p", { className: "muted" }, t(`ui.${area}.intro`)),
      ),
      actions,
    ),
    failed,
    root,
  );

  /** What a field wants: its page's own words, or the range of a number. */
  function asks(name: string, box: Element): string | null {
    const key = `ui.${area}.invalid.${name.split(".")[0]}`;
    if (t(key) !== key) return t(key);
    const input = box.querySelector("input");
    if (!input?.min || !input.max) return null;
    const [min, max] = [input.min, input.max].map((n) =>
      Number(n).toLocaleString(ui.lang),
    );
    const whole = !input.step || Number.isInteger(Number(input.step));
    return t(`ui.error.${whole ? "whole" : "range"}`, { min, max });
  }

  /** Under the field it names, else at the top of the page or of the open dialog. */
  function say(code: string, name?: string) {
    const box = name && document.querySelector(`[data-field="${name}"]`);
    const text =
      (box && code === "invalid_value" && asks(name, box)) ||
      t(`ui.error.${code}`);
    if (box) {
      const id = "field-error";
      box.append(h("p", { id, className: id, role: "alert" }, text));
      const control = box.querySelector("input,select,textarea");
      control?.setAttribute("aria-invalid", "true");
      const hint = control?.getAttribute("aria-describedby");
      control?.setAttribute("aria-describedby", hint ? `${id} ${hint}` : id);
      return;
    }
    failed.textContent = text;
    failed.hidden = false;
    const dialog = document.querySelector("dialog[open]");
    if (dialog) dialog.prepend(failed);
    else root.before(failed);
    failed.scrollIntoView({ block: "nearest" });
  }
  function hush() {
    failed.hidden = true;
    for (const e of document.querySelectorAll(".field-error")) e.remove();
    for (const e of document.querySelectorAll("[aria-invalid]")) {
      e.removeAttribute("aria-invalid");
      const hint = e.getAttribute("aria-describedby")?.split(" ")[1];
      if (hint) e.setAttribute("aria-describedby", hint);
      else e.removeAttribute("aria-describedby");
    }
  }

  const call = async (fn: string, input: unknown) => {
    hush();
    try {
      const r = await ui.call<Result<unknown>>(fn, input);
      if (r.ok) return { value: r.value };
      say(r.error.code, r.error.field);
    } catch (e) {
      const code = e instanceof DeploError ? e.code : "INTERNAL";
      // A search leaves nothing to see after a reload.
      say(code === "TIMEOUT" && fn === "abuse.search" ? "search_long" : code);
    }
    return null;
  };
  pages[area].render({
    ui,
    root,
    actions,
    t,
    call: call as Ctx["call"],
  });
}

// Outside Deplo there are no messages to translate with: the SDK's own reason is all there is.
defineUI().then(mount, (e: Error) =>
  document.body.append(h("p", { className: "notice bad" }, e.message)),
);
