import "server-only";

import { StringDecoder } from "node:string_decoder";

const MAX_QUEUED_CHUNKS = 1024;
// Cloudflare, as proxy or tunnel, cuts a response nothing was sent on for 100 s.
const KEEP_ALIVE_MS = 25_000;

interface StreamedSession {
  id: string;
  onExit?: (error?: string) => void;
}

// The server-sent events a logs or console viewer reads: session, data, failure, exit.
export function sessionEventStream<S extends StreamedSession>(
  request: Request,
  session: S,
  subscribe: (session: S, onChunk: (chunk: Buffer) => void) => () => void,
): Response {
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let unsubscribe: () => void = () => {};
      const keepAlive = setInterval(() => {
        if ((controller.desiredSize ?? 0) > 0)
          controller.enqueue(encoder.encode(": keep-alive\n\n"));
      }, KEEP_ALIVE_MS);
      const closeStream = () => {
        clearInterval(keepAlive);
        unsubscribe();
        try {
          controller.close();
        } catch {}
      };
      const send = (event: string, data: string) => {
        const size = controller.desiredSize;
        if (size === null) return;
        if (size < -MAX_QUEUED_CHUNKS) {
          closeStream();
          return;
        }
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        );
      };

      send("session", session.id);

      const decoder = new StringDecoder("utf8");
      unsubscribe = subscribe(session, (chunk) => {
        try {
          const text = decoder.write(chunk);
          if (text) send("data", text);
        } catch {}
      });

      session.onExit = (error) => {
        clearInterval(keepAlive);
        try {
          if (error) send("failure", error);
          send("exit", "");
          controller.close();
        } catch {}
      };

      if (request.signal.aborted) {
        closeStream();
        return;
      }
      request.signal.addEventListener("abort", closeStream);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
