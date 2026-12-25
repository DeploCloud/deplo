import "server-only";

/** Answers as soon as `run` says its state is saved: the rest goes on in this process, and a failure there is only logged. */
export function onceSaved<T>(
  what: string,
  run: (saved: (value: T) => void) => Promise<unknown>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let answered = false;
    const saved = (value: T) => {
      answered = true;
      resolve(value);
    };
    run(saved).then(
      () => reject(new Error(`${what} ended without saving anything.`)),
      (e) => {
        if (answered)
          console.error(`[extensions] ${what} failed once accepted:`, e);
        else reject(e);
      },
    );
  });
}
