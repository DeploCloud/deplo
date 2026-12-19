// The messages between the panel and the Extension Host child, over Node's IPC channel.

export type Group = "functions" | "schedules" | "events";

// A crash is the child dying; the child itself reports the other three.
export type Failure = "crash" | "timeout" | "memory" | "exception";

export type ErrorCode =
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "BAD_INPUT"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "INTERNAL"
  | "TIMEOUT";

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
  timeoutMs: number;
  memoryLimitMb: number;
}

export type ToChild =
  RunMessage | { t: "reply"; exec: string; callId: number; reply: CallReply };

/** How one execution ended; `failure` null with ok false is a refusal the worker left uncaught. */
export type Outcome =
  | { ok: true; value: unknown }
  | { ok: false; failure: Failure | null; message: string };

export type FromChild =
  | { t: "ready" }
  | { t: "call"; exec: string; callId: number; action: string; input: string }
  | { t: "log"; exec: string; level: "log" | "error"; text: string }
  | { t: "done"; exec: string; outcome: Outcome };
