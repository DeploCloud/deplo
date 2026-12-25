import type { Caller, WebhookRequest } from "@deplocloud/sdk/manifest";
import { handleBilling, refusal } from "./api";
import { runCallbacks } from "./callbacks";
import { runAdvance, runReconcile } from "./engine";
import { events as eventHandlers } from "./events";
import { type Budget, budget, codeOf } from "./shared/host";
import { loadPanel } from "./shared/service";
import { type Refusal, refuse } from "./shared/types";
import { functions as abuse } from "./staff/abuse";
import { functions as customers } from "./staff/customers";
import { functions as email } from "./staff/email";
import { functions as integrations } from "./staff/integrations";
import { functions as ips } from "./staff/ips";
import { functions as overview } from "./staff/overview";
import { functions as products } from "./staff/products";
import { functions as servers } from "./staff/servers";
import { functions as services } from "./staff/services";
import { functions as settings } from "./staff/settings";

const staff = {
  ...overview,
  ...customers,
  ...services,
  ...products,
  ...servers,
  ...ips,
  ...abuse,
  ...integrations,
  ...email,
  ...settings,
};
/** What a page can call, by name. */
export type Functions = typeof staff;

/**
 * Every handler goes through here: a run that throws counts for the breaker that pauses the worker,
 * so what goes wrong is `instead`. Only the code is logged, since a message may hold a secret.
 */
const guarded =
  <A extends unknown[], T>(
    name: string,
    run: (...args: A) => Promise<T>,
    instead: (refusal: Refusal) => T,
  ) =>
  async (...args: A): Promise<T> => {
    try {
      await loadPanel();
      return await run(...args);
    } catch (e) {
      const code = codeOf(e);
      console.error(`${name}: ${code}`);
      return instead({
        code: "unavailable",
        message: "The request did not reach its end. Try it again as it is.",
        owner: "deplo",
        retryAfter: code === "RATE_LIMITED" ? 60 : 5,
      });
    }
  };

const each = <V, W>(map: Record<string, V>, wrap: (name: string, v: V) => W) =>
  Object.fromEntries(Object.entries(map).map(([k, v]) => [k, wrap(k, v)]));

const nothing = () => undefined;
const timed = (name: string, run: (b: Budget) => Promise<void>) =>
  guarded<[], void>(name, () => run(budget()), nothing);

export const functions = each(
  staff as Record<string, (input: never, who?: Caller) => Promise<unknown>>,
  (name, run) =>
    guarded(name, run, ({ code, owner, message, retryAfter }) =>
      refuse(code, owner, message, { retryAfter }),
    ),
);

export const schedules = {
  advance: timed("advance", runAdvance),
  callbacks: timed("callbacks", runCallbacks),
  reconcile: timed("reconcile", runReconcile),
};

export const events = each(eventHandlers, (name, run) =>
  guarded(name, run, nothing),
);

export const webhooks = {
  billing: guarded(
    "billing",
    (request: WebhookRequest) => handleBilling(request),
    (why) => refusal(503, why),
  ),
};
