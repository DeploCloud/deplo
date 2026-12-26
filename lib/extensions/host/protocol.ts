// The messages between the panel and the Extension Host child, over Node's IPC channel.
import type { Caller } from "@deplocloud/sdk/manifest";
import type { ErrorCode } from "@deplocloud/sdk/ui";

export const CALLS_PER_RUN = 100;
export const OVER_CALLS = `over ${CALLS_PER_RUN} calls in one run`;

export type Group = "functions" | "schedules" | "events" | "webhooks";

// A crash is the child dying; the child itself reports the other three.
export type Failure = "crash" | "timeout" | "memory" | "exception";

export type { ErrorCode } from "@deplocloud/sdk/ui";

/** What `__deplo.call` resolves or rejects with; `refusal` marks a no that never counts as the worker's failure. */
export type CallReply =
  | { ok: true; value: unknown }
  | { ok: false; code: ErrorCode; message: string; refusal: boolean };

export interface RunMessage {
  t: "run";
  exec: string;
  source: string;
  group: Group;
  name: string;
  input: unknown;
  // Who clicked, for a function alone.
  caller?: Caller;
  timeoutMs: number;
  memoryLimitMb: number;
}

export type ToChild =
  RunMessage | { t: "reply"; exec: string; callId: number; reply: CallReply };

/** How one execution ended; `failure` null with ok false is a refusal the worker left uncaught, with its code. */
export type Outcome =
  | { ok: true; value: unknown }
  | { ok: false; failure: Failure | null; message: string; code?: ErrorCode };

export type FromChild =
  | { t: "ready" }
  | { t: "call"; exec: string; callId: number; action: string; input: string }
  | { t: "log"; exec: string; level: "log" | "error"; text: string }
  | { t: "done"; exec: string; outcome: Outcome };
