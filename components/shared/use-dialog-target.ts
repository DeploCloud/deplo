"use client";

import * as React from "react";

/**
 * What a dialog is open on. It stays after a close, so a save that fails can open the dialog again
 * with what was typed; `key` changes at each `show`, so what was cancelled never comes back.
 */
export function useDialogTarget<T>(initial: T | null = null) {
  const [state, setState] = React.useState({
    target: initial,
    open: initial !== null,
    key: 0,
  });
  return {
    ...state,
    show: (target: T) =>
      setState((s) => ({ target, open: true, key: s.key + 1 })),
    onOpenChange: (open: boolean) => setState((s) => ({ ...s, open })),
  };
}
