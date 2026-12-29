import "server-only";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** How long an update waits for what; the tests shorten it. */
export const timing = {
  poll: 2 * SECOND,
  heartbeat: 30 * SECOND,
  // A running row nobody touched for this long has nobody behind it.
  stale: 2 * MINUTE,
  // Up and healthy, then unchanged for `stable`.
  healthy: 15 * MINUTE,
  stable: 30 * SECOND,
  answer: 2 * MINUTE,
  deploy: 2 * 60 * MINUTE,
  // How long a server may be silent before what was asked of it has failed.
  silence: 3 * MINUTE,
  putBack: 30 * MINUTE,
};

export const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
