"use client";

import * as React from "react";
import dynamic from "next/dynamic";

const WelcomeCelebration = dynamic(() =>
  import("./welcome-celebration").then((m) => m.WelcomeCelebration),
);

/** Its code comes with the one visit that shows it. */
export function WelcomeGate(props: {
  show: boolean;
  takeoverOf: string | null;
  hasTwoFactor: boolean;
}) {
  const [armed] = React.useState(props.show);
  return armed ? <WelcomeCelebration {...props} /> : null;
}
