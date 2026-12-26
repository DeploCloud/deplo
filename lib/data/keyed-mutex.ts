type Tail = Promise<unknown>;

const REGISTRY_KEY = Symbol.for("deplo.data.keyed-mutex");
const g = globalThis as unknown as { [REGISTRY_KEY]?: Map<string, Tail> };

const chains: Map<string, Tail> = (g[REGISTRY_KEY] ??= new Map());

export function withKeyedLock<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);

  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, tail);

  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });

  return run;
}

/** Every lock, taken in the order given. */
export function withKeyedLocks<T>(
  keys: string[],
  fn: () => Promise<T>,
): Promise<T> {
  return keys.reduceRight<() => Promise<T>>(
    (run, key) => () => withKeyedLock(key, run),
    fn,
  )();
}

/** Takes the lock and hands back its release, for work that ends outside one call (a streamed restore). */
export function holdKeyedLock(key: string): Promise<() => void> {
  return new Promise((held) => {
    void withKeyedLock(
      key,
      () => new Promise<void>((release) => held(release)),
    );
  });
}

export function hasPendingLock(key: string): boolean {
  return chains.has(key);
}

export function hasPendingLockLike(pattern: RegExp): boolean {
  return [...chains.keys()].some((key) => pattern.test(key));
}
