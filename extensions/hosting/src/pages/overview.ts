import {
  badge,
  button,
  type Ctx,
  h,
  notice,
  skeleton,
  type Tone,
} from "../shared/kit";
import type { ProductRow, State } from "../shared/types";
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

export async function render(ctx: Ctx) {
  const { ui, root, t, call } = ctx;
  root.replaceChildren(skeleton(ctx, 5));
  const got = await call("overview.read", {});
  if (!got) {
    root.replaceChildren(button(t("ui.common.retry"), () => render(ctx)));
    return;
  }
  const { counts, problems, steps, sold, can }: Overview = got.value;
  const mayOpen = (page: string) => can.includes(NEEDS[page]);
  const title = (page: string) => t(`ui.${page.slice(1)}.title`);
  const go = (page: string | null, state?: State) =>
    page !== null &&
    mayOpen(page) &&
    button(t("ui.overview.go", { page: title(page) }), () =>
      state
        ? ui.open(`/extensions/hosting${page}?state=${state}`)
        : ui.navigate(page),
    );

  const needsYou = h(
    "section",
    { className: "stack" },
    h("h2", null, t("ui.overview.problems")),
    ...problems.map(({ kind, count, page, names }) =>
      notice(
        h(
          "div",
          { className: "row between" },
          h(
            "p",
            null,
            t(`ui.overview.problem.${kind}`, {
              count,
              names: names?.join(", ") ?? "",
            }),
          ),
          go(page, STATE_OF[kind]),
        ),
        TONES[kind],
      ),
    ),
    !problems.length && h("p", { className: "muted" }, t("ui.overview.fine")),
  );
  const numbers = h(
    "section",
    { className: "stack" },
    h("h2", null, t("ui.services.title")),
    h(
      "dl",
      { className: "stats" },
      ...(["active", "provisioning", "suspended"] as const).map((state) =>
        h(
          "div",
          { className: "card" },
          h("dt", { className: "muted" }, t(`ui.common.state.${state}`)),
          h("dd", null, counts[state].toLocaleString(ui.lang)),
        ),
      ),
    ),
  );

  const open = steps.filter((s) => !s.done && !s.skipped);

  function toDo({ step, missing }: Step, first: boolean): Node[] {
    const path = missing === "mail" ? MAIL_SETTINGS : WHERE[step];
    const look = first ? "primary" : "";
    const ours = Object.hasOwn(NEEDS, path);
    const may = !ours || mayOpen(path);
    const act = !ours
      ? button(t("ui.email.open_settings"), () => ui.open(path), look)
      : missing === "product"
        ? button(
            t("ui.overview.prepare"),
            async () => {
              if (await prepared(ctx)) ui.navigate(path);
            },
            look,
          )
        : button(
            t("ui.overview.go", { page: title(path) }),
            () => ui.navigate(path),
            look,
          );
    const only = !ours
      ? t("ui.overview.only_admin")
      : !may &&
        t("ui.overview.only", {
          permission: t(`permissions.ext.hosting.${NEEDS[path]}`),
        });
    return [
      h("p", null, t(`ui.overview.step.${step}.${missing ?? "why"}`)),
      ...(only ? [h("p", { className: "muted" }, only)] : []),
      h(
        "div",
        { className: "row" },
        may && act,
        can.includes("manage_settings") && later(step, true),
      ),
    ];
  }
  const later = (step: StepName, skipped: boolean) =>
    button(t(skipped ? "ui.overview.skip" : "ui.overview.unskip"), async () => {
      if (await call("overview.skip", { step, skipped })) await render(ctx);
    });

  const selling = h(
    "details",
    { className: "card selling", open: !!open.length || !sold },
    h(
      "summary",
      null,
      h("h2", null, t("ui.overview.selling")),
      h(
        "span",
        { className: "muted" },
        t("ui.overview.progress", {
          done: steps.filter((s) => s.done).length,
          total: steps.length,
        }),
      ),
    ),
    h(
      "div",
      { className: "stack" },
      !!open.length &&
        h("p", { className: "muted" }, t("ui.overview.selling_intro")),
      !open.length && !sold && notice(t("ui.overview.ready"), "good"),
      h(
        "ol",
        null,
        ...steps.map((s) => {
          const state = s.done ? "done" : s.skipped ? "skipped" : "todo";
          return h(
            "li",
            null,
            h(
              "div",
              { className: "stack" },
              h(
                "div",
                { className: "row between" },
                h("strong", null, t(`ui.overview.step.${s.step}.title`)),
                h(
                  "span",
                  { className: "row" },
                  badge(t(`ui.overview.state.${state}`), s.done ? "good" : ""),
                  state === "skipped" &&
                    can.includes("manage_settings") &&
                    later(s.step, false),
                ),
              ),
              ...(state === "todo" ? toDo(s, s === open[0]) : []),
            ),
          );
        }),
      ),
    ),
  );

  root.replaceChildren(
    ...(sold
      ? [needsYou, numbers, selling]
      : [selling, ...(problems.length ? [needsYou] : [])]),
  );
}
