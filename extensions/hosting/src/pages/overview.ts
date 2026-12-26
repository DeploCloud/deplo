import { type Look, swatch } from "../shared/art";
import { overviewBones } from "../shared/bones";
import { icon } from "../shared/flat";
import { button, type Ctx, h, head, part, tip, type Tone } from "../shared/kit";
import type { ProductRow, State } from "../shared/types";
import { type Standing, world } from "../shared/world";
import type { Overview, Problem, Step, StepName } from "../staff/overview";
import { MAIL_SETTINGS } from "./email";

/** Who may open each page the overview leads to. */
const NEEDS: Record<string, string> = {
  "/services": "view_services",
  "/servers": "view_servers",
  "/customers": "view_customers",
  "/integrations": "manage_integrations",
  "/ips": "manage_ip_pool",
  "/email": "manage_email",
  "/products": "manage_products",
};
/** Where a step is done: a page of ours, or one of the panel that only its administrators open. */
const WHERE: Record<StepName, string> = {
  brand: "/settings/platform?tab=branding",
  zone: "/settings/platform?tab=general#generated-zone-row",
  ip: "/ips",
  email: "/email",
  backup: "/settings/servers",
  product: "/products",
  billing: "/integrations",
};
/** The services a problem counts. */
const STATE_OF: Partial<Record<Problem["kind"], State>> = {
  creations_failed: "failed",
  services_gone: "deleted",
};
const TONES: Record<Problem["kind"], Tone> = {
  storage_full: "bad",
  creations_failed: "bad",
  services_gone: "bad",
  services_elsewhere: "bad",
  addresses_missing: "bad",
  addresses_owed: "warn",
  servers_offline: "bad",
  servers_full: "warn",
  callbacks_failed: "warn",
  emails_failed: "warn",
};

const STATS = [
  ["active", "active"],
  ["provisioning", "coming"],
  ["suspended", "stopped"],
] as const satisfies [State, Look][];

/** A first product to edit: the smallest useful size of an app that asks for nothing. */
async function prepared({ call }: Ctx): Promise<boolean> {
  // Somebody may have made one since this page was read.
  const have = await call("products.list", {});
  if (!have) return false;
  if (have.value.length) return true;
  const got = await call("products.templates", {});
  if (!got) return false;
  const sellable = got.value.flatMap((app) =>
    app.variants
      .filter((v) => !v.inputs.length && !v.publishesPorts)
      .slice(0, 1)
      .map((variant) => ({ app, variant })),
  );
  const first = sellable.find((s) => s.app.slug === "n8n") ?? sellable[0];
  // Nothing fits: the page of the products says what can be sold.
  if (!first) return true;
  const product: Omit<ProductRow, "active" | "created_at" | "updated_at"> = {
    id: `${first.app.slug}-small`,
    name: `${first.app.name} Small`,
    mode: "app",
    template_slug: first.app.slug,
    variant_slug: first.variant.slug,
    inputs_json: "{}",
    cpu_millis: 1000,
    memory_mb: 2048,
    processes: null,
    disk_gb: 10,
    backup_gb: 10,
    bandwidth_mbit: null,
    apps: null,
    databases: null,
    ip_kind: "shared",
    ip_count: 1,
    addons_json: "[]",
    upgrade_url: null,
  };
  return !!(await call("products.save", { product, create: true }));
}

/** `at` is the step of the setup somebody is on; without one it is the first still to do. */
export async function render(ctx: Ctx, at?: StepName) {
  const { ui, root, t, call } = ctx;
  if (!root.childElementCount) root.append(overviewBones(ctx));
  const got = await call("overview.read", {});
  if (!got) {
    root.replaceChildren(button(t("ui.common.retry"), () => render(ctx, at)));
    return;
  }
  const o: Overview = got.value;
  if (at || !o.sold) setup(ctx, o, at);
  else shop(ctx, o);

  function shop(ctx: Ctx, { counts, problems, steps, can }: Overview) {
    const mayOpen = (page: string) => can.includes(NEEDS[page]);
    const services = (state: State) =>
      ui.open(`/extensions/hosting/services?state=${state}`);
    const left = steps.filter((s) => !s.done && !s.skipped);
    root.replaceChildren(
      h(
        "section",
        { className: "stage" },
        world(standings(steps), {
          go: (step) => setup(ctx, o, step),
          counts: STATS.map(([state, look]) => [look, counts[state]]),
        }),
        h(
          "div",
          { className: "strip counts" },
          ...STATS.map(([state, look]) => {
            const open = button(t(`ui.common.state.${state}`), () =>
              services(state),
            );
            open.className = "link";
            open.disabled = !mayOpen("/services");
            return h(
              "div",
              null,
              h("b", null, counts[state].toLocaleString(ui.lang)),
              h("div", { className: "row" }, swatch(look), open),
            );
          }),
        ),
      ),
      problems.length
        ? part(
            t("ui.overview.problems"),
            h(
              "div",
              { className: "lines" },
              ...problems.map((p) => problem(p, mayOpen, services)),
            ),
          )
        : h(
            "p",
            { className: "row good calm" },
            icon("circle-check"),
            t("ui.overview.fine"),
          ),
      ...(left.length
        ? [
            part(
              t("ui.overview.selling"),
              h(
                "div",
                { className: "row between" },
                h(
                  "div",
                  null,
                  h("strong", null, title(left[0].step)),
                  h("p", { className: "muted" }, words(t, left[0])),
                ),
                button(
                  t("ui.overview.continue"),
                  () => setup(ctx, o, left[0].step),
                  problems.length ? "" : "primary",
                ),
              ),
            ),
          ]
        : []),
    );
  }

  function problem(
    { kind, count, page, names }: Problem,
    mayOpen: (page: string) => boolean,
    services: (state: State) => void,
  ) {
    const state = STATE_OF[kind];
    const open =
      page !== null &&
      mayOpen(page) &&
      button(
        t("ui.overview.go", { page: t(`ui.${page.slice(1)}.title`) }),
        () => (state ? services(state) : ui.navigate(page)),
      );
    if (open) open.className = "link muted";
    return h(
      "div",
      { className: `line ${TONES[kind]}` },
      icon(TONES[kind] === "bad" ? "circle-x" : "triangle-exclamation-point"),
      h(
        "p",
        { className: "grow" },
        t(`ui.overview.problem.${kind}`, {
          count,
          names: names?.join(", ") ?? "",
        }),
      ),
      open,
    );
  }

  function title(step: StepName) {
    return t(`ui.overview.step.${step}.title`);
  }
}

const words = (t: Ctx["t"], { step, missing }: Step) =>
  t(`ui.overview.step.${step}.${missing ?? "why"}`);

const standings = (steps: Step[], at?: StepName) =>
  Object.fromEntries(
    steps.map((s) => [
      s.step,
      s.done ? "done" : s.step === at ? "now" : "todo",
    ]),
  ) as Record<StepName, Standing>;

/** Getting ready to sell: the business in one picture, a piece a step. */
function setup(ctx: Ctx, o: Overview, at?: StepName) {
  const { ui, root, t, call } = ctx;
  const { steps, can, sold } = o;
  const open = steps.filter((s) => !s.done && !s.skipped);
  const step = steps.find((s) => s.step === at) ?? open[0];
  const go = (name?: StepName) => {
    setup(ctx, o, name);
    root.querySelector("h2")?.focus();
  };

  const draw = (title: string, text: string, ...on: (Node | false)[]) =>
    root.replaceChildren(
      head(ctx, t("ui.overview.selling"), {
        back: sold ? () => render(ctx) : undefined,
        sub: t("ui.overview.progress", {
          done: steps.filter((s) => s.done).length,
          total: steps.length,
        }),
      }),
      h(
        "section",
        { className: "stage tall" },
        world(standings(steps, step?.step), { at: step?.step ?? "brand", go }),
        h(
          "ol",
          { className: "strip" },
          ...steps.map((s, i) => {
            const now = s === step;
            const name = button(t(`ui.overview.step.${s.step}.title`), () =>
              go(s.step),
            );
            name.className = "link";
            const item = h(
              "li",
              {
                className: [s.done && "done", now && "now"]
                  .filter(Boolean)
                  .join(" "),
              },
              h(
                "span",
                { className: "dot", "aria-hidden": "true" },
                s.done ? icon("check", 12) : String(i + 1),
              ),
              h(
                "div",
                null,
                name,
                s.skipped &&
                  !s.done &&
                  h(
                    "span",
                    { className: "muted small" },
                    t("ui.overview.state.skipped"),
                  ),
              ),
            );
            if (now) item.setAttribute("aria-current", "step");
            return item;
          }),
        ),
      ),
      h(
        "section",
        { className: "todo" },
        h(
          "div",
          { className: "says" },
          h("h2", { tabIndex: -1 }, title),
          h("p", { className: "muted" }, text),
        ),
        h("div", { className: "row acts" }, ...on),
      ),
    );

  if (!step)
    return draw(
      t("ui.overview.ready"),
      t("ui.overview.ready_text"),
      button(
        t("ui.overview.go", { page: t("ui.integrations.title") }),
        () => ui.navigate("/integrations"),
        "primary",
      ),
    );

  const title = t(`ui.overview.step.${step.step}.title`);
  if (step.done) {
    const next = steps[steps.indexOf(step) + 1] ?? open[0];
    return draw(
      title,
      words(t, step),
      button(
        t("ui.common.forward"),
        () => go(next?.step),
        "primary",
        "arrow-right",
      ),
    );
  }

  const { missing } = step;
  const path = missing === "mail" ? MAIL_SETTINGS : WHERE[step.step];
  // The rest is done in the settings of the panel, which only its administrators open.
  const ours = Object.hasOwn(NEEDS, path);
  const may = !ours || can.includes(NEEDS[path]);
  const act = !ours
    ? button(
        t("ui.email.open_settings"),
        () => ui.open(path),
        "primary",
        "external-link",
      )
    : missing === "product"
      ? button(
          t("ui.overview.prepare"),
          async () => {
            if (await prepared(ctx)) ui.navigate(path);
          },
          "primary",
        )
      : button(
          t("ui.overview.go", { page: t(`ui.${path.slice(1)}.title`) }),
          () => ui.navigate(path),
          "primary",
        );
  draw(
    title,
    may
      ? words(t, step)
      : `${words(t, step)} ${t("ui.overview.only", {
          permission: t(`permissions.ext.hosting.${NEEDS[path]}`),
        })}`,
    can.includes("manage_settings") &&
      button(
        t(step.skipped ? "ui.overview.unskip" : "ui.overview.skip"),
        async () => {
          const input = { step: step.step, skipped: !step.skipped };
          if (await call("overview.skip", input))
            await render(ctx, step.skipped ? step.step : undefined);
        },
        "ghost",
      ),
    !ours &&
      tip("only-admin", t("ui.overview.only_admin"), t("ui.common.info")),
    may && act,
  );
}
