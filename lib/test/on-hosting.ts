const PROFILE = Symbol.for("deplo.instance-profile");

/** Runs `fn` as a hosting Deplo, then puts the profile back: what only a hosting one may set up. */
export async function onHosting<T>(fn: () => Promise<T>): Promise<T> {
  const slot = globalThis as Record<symbol, unknown>;
  const before = slot[PROFILE];
  slot[PROFILE] = "hosting";
  try {
    return await fn();
  } finally {
    if (before === undefined) delete slot[PROFILE];
    else slot[PROFILE] = before;
  }
}
