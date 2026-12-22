import {
  ERROR_CODES,
  PROTOCOL_VERSION,
  THEME_VARIABLES,
  type CallMessage,
  type ErrorCode,
  type Theme,
} from "@deplocloud/sdk/ui";

/** The port of a `deplo.connect` the frame itself sent in this protocol version, else null. */
export function connectPort(
  event: Pick<MessageEvent, "source" | "data" | "ports">,
  frame: Window | null | undefined,
): MessagePort | null {
  if (!frame || event.source !== frame) return null;
  const d = event.data as { type?: unknown; v?: unknown } | null;
  if (typeof d !== "object" || d === null) return null;
  if (d.type !== "deplo.connect" || d.v !== PROTOCOL_VERSION) return null;
  return event.ports.length === 1 ? event.ports[0] : null;
}

/** A page's `call`, checked field by field; anything else on the port is dropped. */
export function asCall(data: unknown): CallMessage | null {
  const d = data as Partial<CallMessage> | null;
  if (typeof d !== "object" || d === null || d.type !== "call") return null;
  if (!Number.isSafeInteger(d.id)) return null;
  if (typeof d.fn !== "string" || !d.fn || d.fn.length > 200) return null;
  return { type: "call", id: d.id!, fn: d.fn, input: d.input ?? {} };
}

/** The page a frame asks to go to, when it is one this extension has. */
export function asNavigate<T extends { path: string }>(
  data: unknown,
  pages: readonly T[],
): T | null {
  const d = data as { type?: unknown; path?: unknown } | null;
  if (typeof d !== "object" || d === null || d.type !== "navigate") return null;
  return pages.find((p) => p.path === d.path) ?? null;
}

/** The panel's theme as the page gets it: the 28 variables, read off the document. */
export function readTheme(root: Element, mode: Theme["mode"]): Theme {
  const style = getComputedStyle(root);
  const vars: Theme["vars"] = {};
  for (const name of THEME_VARIABLES) {
    const value = style.getPropertyValue(name).trim();
    if (value) vars[name] = value;
  }
  return { mode, vars };
}

/** An answer of the call route as the page may see it: a fixed code, never anything else. */
export function pageError(error: unknown): {
  code: ErrorCode;
  message: string;
} {
  const e = error as { code?: unknown; message?: unknown } | null;
  const code = (ERROR_CODES as readonly unknown[]).includes(e?.code)
    ? (e!.code as ErrorCode)
    : "INTERNAL";
  const message = typeof e?.message === "string" ? e.message : code;
  return { code, message };
}
