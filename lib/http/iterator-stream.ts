// The caller reads `first` before answering, so a refusal can still be a JSON error.
export function streamFrom<T>(
  first: T,
  rest: AsyncIterator<T>,
  encode: (v: T) => Uint8Array,
  close: () => void = () => {},
  onError?: (e: unknown) => void,
): ReadableStream<Uint8Array> {
  let sentFirst = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!sentFirst) {
        sentFirst = true;
        controller.enqueue(encode(first));
        return;
      }
      try {
        const next = await rest.next();
        if (next.done) {
          close();
          controller.close();
        } else controller.enqueue(encode(next.value));
      } catch (e) {
        onError?.(e);
        close();
        controller.error(e);
      }
    },
    async cancel() {
      await rest.return?.();
      close();
    },
  });
}
