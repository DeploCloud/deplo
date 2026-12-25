import {
  ERROR_CODES,
  isDownload,
  isPanelPath,
  PROTOCOL_VERSION,
  THEME_VARIABLES,
  type CallMessage,
  type DownloadFile,
  type DropdownMessage,
  type DropdownOption,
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

const MAX_OPTIONS = 1000;
const MAX_LABEL = 500;

/** The dropdown a page asks for, checked field by field like a call. */
export function asDropdown(data: unknown): DropdownMessage | null {
  const d = data as Partial<DropdownMessage> | null;
  if (typeof d !== "object" || d === null || d.type !== "dropdown") return null;
  if (!Number.isSafeInteger(d.id) || !Number.isSafeInteger(d.selected))
    return null;
  if (!Array.isArray(d.options) || !d.options.length) return null;
  if (d.options.length > MAX_OPTIONS) return null;
  const text = (v: unknown) =>
    typeof v === "string" ? v.slice(0, MAX_LABEL) : "";
  const { x, y, width, height } = d.rect ?? ({} as Record<string, unknown>);
  if (![x, y, width, height].every(Number.isFinite)) return null;
  return {
    type: "dropdown",
    id: d.id!,
    options: d.options.map((o: Partial<DropdownOption> | null) => ({
      label: text(o?.label),
      ...(o?.disabled === true ? { disabled: true } : {}),
      ...(text(o?.group) ? { group: text(o?.group) } : {}),
    })),
    selected: d.selected! < d.options.length ? d.selected! : -1,
    label: text(d.label),
    rect: { x, y, width, height } as DropdownMessage["rect"],
  };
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

/** The query of the panel's address as a page gets it: text only, the last value of a repeated name. */
export function pageQuery(
  params: Record<string, string | string[] | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(params).flatMap(([name, value]) => {
      const last = Array.isArray(value) ? value.at(-1) : value;
      return last === undefined ? [] : [[name, last]];
    }),
  );
}

/** The panel page a frame asks to leave for, resolved on the panel's own origin; null for anything else. */
export function asOpen(data: unknown, origin: string): string | null {
  const d = data as { type?: unknown; path?: unknown } | null;
  if (typeof d !== "object" || d === null || d.type !== "open") return null;
  if (!isPanelPath(d.path) || !URL.canParse(d.path, origin)) return null;
  const url = new URL(d.path, origin);
  // A route is not a page: opening one would only run it.
  if (url.origin !== origin || /^\/api(\/|$)/.test(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}

const EXTENSION: Record<DownloadFile["type"], string> = {
  "text/plain": ".txt",
  "application/json": ".json",
  "text/csv": ".csv",
};

/** The text file a frame asks to save. Its name always ends as its type does, so it is never opened as a page or a program. */
export function asDownload(data: unknown): DownloadFile | null {
  const d = data as { type?: unknown; file?: unknown } | null;
  if (typeof d !== "object" || d === null || d.type !== "download") return null;
  if (!isDownload(d.file)) return null;
  const { type, text } = d.file;
  const name = d.file.name.replace(/\p{Cf}/gu, "");
  const end = EXTENSION[type];
  return {
    name: name.toLowerCase().endsWith(end) ? name : name + end,
    type,
    text,
  };
}

// Browsers call a click "active" for at most five seconds, and nothing tells one from the next.
const GESTURE_MS = 5_000;

/** Lets one request through per gesture: after it, none until that gesture has run out. */
export function oncePerGesture(now: () => number = Date.now) {
  let last = -Infinity;
  return (active: boolean): boolean => {
    if (!active || now() - last < GESTURE_MS) return false;
    last = now();
    return true;
  };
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
