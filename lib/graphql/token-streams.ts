import "server-only";

import { randomUUID } from "node:crypto";

import { whileSignedIn } from "../auth/current-user";
import { accessSweep } from "../attach/live-session-guard";

interface OpenStream {
  id: string;
  authorize: () => Promise<boolean>;
  end: () => void;
}

const streams = new Map<string, OpenStream>();

export const recheckTokenStreams = accessSweep(streams, (s) => s.end());

/** A subscription ended once the API token it was opened with is gone. Call it inside the token's identity. */
export async function whileTokenLives<T>(
  userId: string,
  source: AsyncIterable<T>,
): Promise<AsyncIterableIterator<T>> {
  const it = source[Symbol.asyncIterator]();
  const id = randomUUID();
  const close = async (value?: unknown): Promise<IteratorResult<T>> => {
    streams.delete(id);
    return (await it.return?.(value)) ?? { done: true, value: undefined };
  };
  streams.set(id, {
    id,
    authorize: await whileSignedIn(userId, async () => true),
    end: () => void close().catch(() => {}),
  });
  const live: AsyncIterableIterator<T> = {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      try {
        const r = await it.next();
        if (r.done) streams.delete(id);
        return r;
      } catch (e) {
        streams.delete(id);
        throw e;
      }
    },
    return: close,
  };
  return live;
}
