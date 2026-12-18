"use client";

import * as React from "react";

/** What a dialog or notice last showed, so its text holds still while it closes. */
export function useLastShown<T>(value: T | null): T | null {
  const [shown, setShown] = React.useState(value);
  if (value !== null && value !== shown) setShown(value);
  return value ?? shown;
}
