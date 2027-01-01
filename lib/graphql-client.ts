"use client";

export class GraphQLRequestError extends Error {
  constructor(
    message: string,
    readonly errors: {
      message: string;
      extensions?: Record<string, unknown>;
    }[],
  ) {
    super(message);
    this.name = "GraphQLRequestError";
  }
}

import type { ActionResult } from "./result";
import { clientText } from "./i18n/client-text";
import {
  isServerDisconnected,
  reportServerUnreachable,
  ServerUnreachableError,
} from "./server-connection";
import { noteServerTime } from "./http/server-clock";
import { checkSignedIn } from "./auth/signed-out";
import { TEAM_HEADER, isPublicPath, teamSlugFromPath } from "./team-path";
import { assertVariablesDeclared } from "./graphql-vars";

function teamHeader(teamId?: string): Record<string, string> {
  const slug =
    teamId ??
    (typeof location === "undefined"
      ? null
      : teamSlugFromPath(location.pathname));
  return slug ? { [TEAM_HEADER]: slug } : {};
}

interface GqlOptions {
  teamId?: string;
  signal?: AbortSignal;
}

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

function unreachable(): ServerUnreachableError {
  reportServerUnreachable();
  return new ServerUnreachableError();
}

async function readJsonBody<T>(res: Response): Promise<T> {
  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    if (isAbort(e)) throw e;
    throw unreachable();
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw unreachable();
  }
}

function refusal(errors: GraphQLRequestError["errors"]): GraphQLRequestError {
  const [{ message, extensions }] = errors;
  if (
    extensions?.code !== "UNAUTHENTICATED" ||
    typeof location === "undefined" ||
    isPublicPath(location.pathname)
  )
    return new GraphQLRequestError(message, errors);
  void checkSignedIn();
  return new GraphQLRequestError(clientText("signedOut"), errors);
}

/** When GitHub lets this through again, if its limit is why the request failed. */
export function retryAtOf(e: unknown): string | undefined {
  return extensionOf(e, "retryAt");
}

function extensionOf(e: unknown, name: string): string | undefined {
  const value =
    e instanceof GraphQLRequestError
      ? e.errors[0]?.extensions?.[name]
      : undefined;
  return typeof value === "string" ? value : undefined;
}

/** The write went in and only what follows it failed: the form must not come back to add it again. */
const savedAnyway = (e: unknown): boolean =>
  e instanceof GraphQLRequestError && e.errors[0]?.extensions?.saved === true;

export async function gqlAction<TData = unknown, TPick = TData>(
  query: string,
  variables?: Record<string, unknown>,
  pick?: (data: TData) => TPick,
  opts?: GqlOptions,
): Promise<ActionResult<TPick>> {
  try {
    const data = await gql<TData>(query, variables, opts?.signal, opts);
    return { ok: true, data: pick ? pick(data) : (data as unknown as TPick) };
  } catch (e) {
    const error =
      e instanceof GraphQLRequestError
        ? e.message
        : e instanceof Error
          ? e.message
          : clientText("somethingWrong");
    return {
      ok: false,
      error,
      retryAt: retryAtOf(e),
      ...(savedAnyway(e) && { saved: true }),
      ...(e instanceof ServerUnreachableError && { lost: true }),
      appSlug: extensionOf(e, "appSlug"),
      panel: extensionOf(e, "panel"),
    };
  }
}

export async function gql<TData = unknown>(
  query: string,
  variables?: Record<string, unknown>,
  signal?: AbortSignal,
  opts?: GqlOptions,
): Promise<TData> {
  assertVariablesDeclared(query, variables);
  if (isServerDisconnected()) throw new ServerUnreachableError();

  let res: Response;
  try {
    res = await fetch("/api/graphql", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...teamHeader(opts?.teamId),
      },
      body: JSON.stringify({ query, variables }),
      credentials: "same-origin",
      signal,
    });
  } catch (e) {
    if (isAbort(e)) throw e;
    throw unreachable();
  }

  noteServerTime(res);
  const json = await readJsonBody<{
    data?: TData;
    errors?: GraphQLRequestError["errors"];
  }>(res);

  if (json.errors?.length) {
    throw refusal(json.errors);
  }
  if (!res.ok) {
    throw new GraphQLRequestError(
      clientText("requestFailed", { status: res.status }),
      [],
    );
  }
  return json.data as TData;
}

export function gqlSubscribe<TData = unknown>(
  query: string,
  variables: Record<string, unknown> | undefined,
  onData: (data: TData) => void,
  onError?: (error: Error) => void,
  opts?: Pick<GqlOptions, "teamId">,
): () => void {
  const controller = new AbortController();
  let closed = false;

  async function connect(): Promise<void> {
    let res: Response;
    try {
      res = await fetch("/api/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          ...teamHeader(opts?.teamId),
        },
        body: JSON.stringify({ query, variables }),
        credentials: "same-origin",
        signal: controller.signal,
      });
    } catch (e) {
      if (isAbort(e)) throw e;
      throw unreachable();
    }

    noteServerTime(res);
    if (!res.ok || !res.body) {
      const html = (res.headers.get("content-type") ?? "").includes(
        "text/html",
      );
      if (res.status >= 500 || html || !res.body) throw unreachable();
      throw new GraphQLRequestError(
        clientText("subscriptionFailed", { status: res.status }),
        [],
      );
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (!closed) {
      const { value, done } = await reader.read();
      // Only a "complete" event ends a stream; anything else is a cut.
      if (done) throw unreachable();
      buffer += decoder.decode(value, { stream: true });

      let sep: number;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);

        let event = "message";
        const dataLines: string[] = [];
        for (const line of frame.split("\n")) {
          if (line.startsWith(":")) continue;
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:"))
            dataLines.push(line.slice(5).trim());
        }
        if (event === "complete") return;
        if (event !== "next" || dataLines.length === 0) continue;

        let json: { data?: TData; errors?: GraphQLRequestError["errors"] };
        try {
          json = JSON.parse(dataLines.join("\n")) as typeof json;
        } catch {
          continue;
        }
        if (json.errors?.length) {
          throw refusal(json.errors);
        }
        if (json.data !== undefined) onData(json.data as TData);
      }
    }
  }

  (async () => {
    let backoff = 1000;
    while (!closed) {
      if (isServerDisconnected()) {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      try {
        await connect();
        if (!closed) return;
      } catch (e) {
        if (closed || controller.signal.aborted) return;
        onError?.(e instanceof Error ? e : new Error(String(e)));
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 10_000);
      }
    }
  })();

  return () => {
    closed = true;
    controller.abort();
  };
}
