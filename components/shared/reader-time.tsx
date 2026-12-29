"use client";

import * as React from "react";

const never = () => () => {};

/** Text with an hour in it: the server writes it in its own time zone, the browser writes it again in the reader's. */
export function ReaderTime({ children }: { children: React.ReactNode }) {
  const hydrated = React.useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  return (
    <span key={hydrated ? "reader" : "server"} suppressHydrationWarning>
      {children}
    </span>
  );
}
