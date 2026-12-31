import "server-only";

const REFRESH_DELAY_MS = 1_000;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Held<T> {
  at: number;
  value?: T;
  loading?: Promise<T>;
}

// Kept in memory and refreshed behind the reader, so a page never waits for the catalog twice.
export function held<T>(
  name: string,
  ttl: number,
  load: (last?: T) => Promise<T>,
) {
  const key = Symbol.for(`deplo.templates.${name}`);
  return async (): Promise<T> => {
    const cell = ((globalThis as Record<symbol, unknown>)[key] ??= {
      at: 0,
    }) as Held<T>;
    const last = cell.value;
    if (last !== undefined && Date.now() - cell.at < ttl * 1000) return last;
    // Reading the catalog takes ~100ms of CPU: a refresh waits until this reader has its page.
    cell.loading ??= (
      last === undefined
        ? load()
        : pause(REFRESH_DELAY_MS).then(() => load(last))
    )
      .then((value) => {
        cell.value = value;
        cell.at = Date.now();
        return value;
      })
      .finally(() => {
        cell.loading = undefined;
      });
    if (last === undefined) return cell.loading;
    cell.loading.catch(() => {});
    return last;
  };
}
