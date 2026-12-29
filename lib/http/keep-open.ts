const START_AFTER_MS = 20_000;
const BEAT_EVERY_MS = 15_000;

/**
 * A proxy cuts a request that stays silent (Cloudflare after 100 s). An answer
 * that takes long starts early and sends spaces, which JSON ignores, until it is ready.
 */
export async function keepOpenWhile(
  answer: Promise<Response>,
  startAfterMs = START_AFTER_MS,
  beatEveryMs = BEAT_EVERY_MS,
): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), startAfterMs);
  });
  const quick = await Promise.race([answer, slow]).finally(() =>
    clearTimeout(timer),
  );
  if (quick) return quick;

  const space = new TextEncoder().encode(" ");
  let beat: ReturnType<typeof setInterval> | undefined;
  let left = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(space);
      beat = setInterval(() => controller.enqueue(space), beatEveryMs);
      try {
        const bytes = new Uint8Array(await (await answer).arrayBuffer());
        if (left) return;
        controller.enqueue(bytes);
        controller.close();
      } catch (e) {
        if (!left) controller.error(e);
      } finally {
        clearInterval(beat);
      }
    },
    cancel() {
      left = true;
      clearInterval(beat);
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
