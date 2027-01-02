const PROFILE = Symbol.for("deplo.instance-profile");

/** Runs `fn` as a Deplo with Origin, then puts the profile back: what only Origin may set up. */
export async function onOrigin<T>(fn: () => Promise<T>): Promise<T> {
  const slot = globalThis as Record<symbol, unknown>;
  const before = slot[PROFILE];
  slot[PROFILE] = "origin";
  try {
    return await fn();
  } finally {
    if (before === undefined) delete slot[PROFILE];
    else slot[PROFILE] = before;
  }
}
