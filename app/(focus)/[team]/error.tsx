"use client";

import type { ComponentProps } from "react";
import DashboardError from "@/app/(dashboard)/[team]/error";
import { FocusFrame } from "@/components/apps/new-app-wizard/focus-frame";

export default function FocusError(
  props: ComponentProps<typeof DashboardError>,
) {
  return (
    <FocusFrame exitHref="/" narrow>
      <DashboardError {...props} />
    </FocusFrame>
  );
}
