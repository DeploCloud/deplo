"use client";

import * as React from "react";
import { TEAM_HEADER } from "@/lib/team-path";
import { ABANDON } from "./operations";

/** Tells Deplo to drop a scanned source when the person leaves without importing it. */
export function useAbandonOnLeave(
  when: boolean,
  sourcesTeam: React.RefObject<string>,
) {
  const abandonRef = React.useRef(false);
  React.useEffect(() => {
    abandonRef.current = when;
  });
  React.useEffect(() => {
    const abandon = () => {
      if (!abandonRef.current) return;
      abandonRef.current = false;
      void fetch("/api/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [TEAM_HEADER]: sourcesTeam.current,
        },
        body: JSON.stringify({ query: ABANDON }),
        credentials: "same-origin",
        keepalive: true,
      }).catch(() => {});
    };
    const onPageHide = (e: PageTransitionEvent) => {
      if (!e.persisted) abandon();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      abandon();
    };
  }, [sourcesTeam]);
}
