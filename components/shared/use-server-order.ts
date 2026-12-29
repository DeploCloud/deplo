"use client";

import * as React from "react";

/** A list people reorder by hand: their order holds until the server's own changes. */
export function useServerOrder(ids: string[]) {
  const [order, setOrder] = React.useState(ids);
  const server = ids.join(",");
  const [seen, setSeen] = React.useState(server);
  if (server !== seen) {
    setSeen(server);
    setOrder(ids);
  }
  return [order, setOrder] as const;
}
