import "server-only";

import { V1Error } from "../../extensions/host/v1";
import { endLinkWait } from "../../infra/agent-client/channel-pool";
import { hasPendingLock } from "../keyed-mutex";

const LOCK_WAIT_MS = 2_000;

/** A run has 10 seconds and what holds a lock may take minutes: an action never queues behind it. */
export async function whenFree(...locks: string[]): Promise<void> {
  const until = Date.now() + LOCK_WAIT_MS;
  while (locks.some(hasPendingLock)) {
    if (Date.now() >= until)
      throw new V1Error(
        "UNAVAILABLE",
        "Deplo is still working on this. Try again in a minute.",
      );
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Answers as soon as `run` says its state is saved: the rest goes on in this process, and a failure there is only logged. */
export function onceSaved<T>(
  what: string,
  run: (saved: (value: T) => void) => Promise<unknown>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let answered = false;
    const saved = (value: T) => {
      answered = true;
      endLinkWait();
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
