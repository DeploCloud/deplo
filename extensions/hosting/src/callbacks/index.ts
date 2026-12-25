import { randomId } from "../shared/crypto";
import { type Budget, codeOf } from "../shared/host";
import { all, claim, release, update, type Where } from "../shared/store";
import {
  type CallbackRow,
  type IntegrationRow,
  ok,
  type Result,
  refuse,
  type StaffCode,
} from "../shared/types";
import { deliver } from "./deliver";

const MINUTE = 60_000;
/** Minutes before the next attempt; the last one repeats. */
const WAITS = [1, 2, 5, 15, 30, 60];
const PAUSE_MS = 5 * MINUTE;
/** What a request can take, 8 s, and writing how it went. */
const FETCH_MS = 8_600;
const AT_ONCE = 5;

/** Of the 100 calls of a run: the first look at an integration and one callback, and each callback more. */
const RUN_CALLS = 90;
const FIRST_CALLS = 6;
const MORE_CALLS = 3;

const iso = (at = Date.now()) => new Date(at).toISOString();

// One that is being sent has the last word: its run still writes how it went.
const giveUp = (where: Where<"callbacks">, why?: StaffCode) =>
  update(
    "callbacks",
    { ...where, state: "queued" },
    { state: "failed", body: "", ...(why && { last_error: why }) },
  );

const logged = (e: unknown) => {
  console.error(`callbacks: ${codeOf(e)}`);
  return null;
};

type Due = Pick<CallbackRow, "id" | "body" | "attempts">;

/** The `why` of the delivery, or null when another run has the callback. */
async function send(
  integration: IntegrationRow,
  { id, body, attempts }: Due,
): Promise<string | null> {
  const token = await claim("callbacks", {
    id,
    state: "queued",
    next_at: { lte: iso() },
  });
  if (!token) return null;
  const { received, why } = await deliver(integration, body);
  const tried = { attempts: attempts + 1 };
  // The body can hold an activation link: it goes as soon as nobody needs it.
  await release(
    "callbacks",
    { id },
    token,
    received
      ? {
          ...tried,
          state: "delivered",
          body: "",
          last_error: null,
          delivered_at: iso(),
        }
      : {
          ...tried,
          last_error:
            why === "FORBIDDEN"
              ? "callback_not_approved"
              : `callback_failed: ${why}`,
          next_at: iso(
            Date.now() + WAITS[Math.min(attempts, WAITS.length - 1)] * MINUTE,
          ),
        },
  );
  return why;
}

/** Several callbacks at a time; one alone to a billing back from its pause, to hear if it answers. */
async function serve(
  integration: IntegrationRow,
  budget: Budget,
  room: (callbacks: number) => number,
): Promise<void> {
  const { id } = integration;
  const due: Due[] = await all(
    "callbacks",
    {
      integration_id: id,
      state: "queued",
      next_at: { lte: iso() },
      lease_until: { lt: iso() },
    },
    {
      columns: ["id", "body", "attempts"],
      orderBy: [{ column: "next_at" }, { column: "created_at" }],
      limit: Math.floor(RUN_CALLS / MORE_CALLS),
    },
  );
  let paused = integration.callback_failed_at !== null;
  let batch = due.splice(0, 1);
  if (!paused)
    batch.push(...due.splice(0, room(Math.min(AT_ONCE - 1, due.length))));
  while (batch.length && budget.has(FETCH_MS)) {
    const whys = await Promise.all(
      batch.map((row) => send(integration, row).catch(logged)),
    );
    if (whys.includes("TIMEOUT")) {
      await update("integrations", { id }, { callback_failed_at: iso() });
      return;
    }
    // The address may be approved again, or its DNS right again, before the 24 hours end.
    if (whys.includes("UNAVAILABLE") || whys.includes("FORBIDDEN")) return;
    if (paused) {
      await update("integrations", { id }, { callback_failed_at: null });
      paused = false;
    }
    batch = due.splice(0, room(Math.min(AT_ONCE, due.length)));
  }
}

/** All the billings at the same time, so that a slow one holds nobody else. */
export async function runCallbacks(budget: Budget): Promise<void> {
  await giveUp({ expires_at: { lte: iso() } });
  let left = RUN_CALLS;
  const ready: IntegrationRow[] = [];
  for (const i of await all("integrations")) {
    const why = i.disabled_at
      ? "integration_disabled"
      : i.callback_url
        ? null
        : "callback_missing";
    if (why) {
      left--;
      await giveUp({ integration_id: i.id }, why);
    } else if (
      !i.callback_failed_at ||
      Date.parse(i.callback_failed_at) <= Date.now() - PAUSE_MS
    )
      ready.push(i);
  }
  // More billings than a run can serve take turns.
  const first = Math.floor(Date.now() / MINUTE) % (ready.length || 1);
  const served = [...ready.slice(first), ...ready.slice(0, first)].slice(
    0,
    Math.max(0, Math.floor(left / FIRST_CALLS)),
  );
  left -= served.length * FIRST_CALLS;
  const room = (callbacks: number) => {
    const n = Math.min(callbacks, Math.floor(left / MORE_CALLS));
    left -= n * MORE_CALLS;
    return n;
  };
  await Promise.all(served.map((i) => serve(i, budget, room).catch(logged)));
}

/** Sends `connection.test` now; a refusal says what the billing answered. */
export async function testCallback(
  integration: IntegrationRow,
): Promise<Result<null>> {
  if (integration.disabled_at)
    return refuse(
      "integration_disabled",
      "provider",
      "This integration is turned off.",
    );
  if (!integration.callback_url)
    return refuse(
      "callback_missing",
      "provider",
      "The integration has no callback address. Add it, then try again.",
    );
  const { received, why, said } = await deliver(
    integration,
    JSON.stringify({
      id: randomId("evt"),
      type: "connection.test",
      created_at: iso(),
    }),
  );
  if (received) {
    if (integration.callback_failed_at)
      await update(
        "integrations",
        { id: integration.id },
        { callback_failed_at: null },
      );
    return ok(null);
  }
  if (why === "FORBIDDEN")
    return refuse(
      "callback_not_approved",
      "provider",
      "The callback address is not approved. Save the integration again.",
    );
  return refuse(
    "callback_failed",
    "billing",
    why === "TIMEOUT"
      ? "The billing did not answer within 8 seconds."
      : /^\d+$/.test(why)
        ? `The billing answered ${why}${said && `: "${said}"`}.`
        : "The billing could not be reached. Check its address and its certificate.",
  );
}
