export type ActionResult<T = undefined> =
  | { ok: true; data?: T }
  | {
      ok: false;
      error: string;
      retryAt?: string;
      saved?: boolean;
      /** The connection dropped before the answer: the change may have gone in. */
      lost?: boolean;
      appSlug?: string;
      /** The source panel that gave this answer, when it told who it is. */
      panel?: string;
    };
