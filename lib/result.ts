export type ActionResult<T = undefined> =
  | { ok: true; data?: T }
  | {
      ok: false;
      error: string;
      retryAt?: string;
      saved?: boolean;
      appSlug?: string;
    };
