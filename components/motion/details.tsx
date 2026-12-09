"use client";

import * as React from "react";
import { ExpandChevron } from "@/components/motion/expand-chevron";

const DetailsOpen = React.createContext(false);

/** A native <details> that tells its DetailsChevron whether it is open. */
export function Details({
  defaultOpen = false,
  ...props
}: Omit<React.ComponentProps<"details">, "open" | "onToggle"> & {
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <DetailsOpen.Provider value={open}>
      <details
        {...props}
        open={open}
        onToggle={(e) => setOpen(e.currentTarget.open)}
      />
    </DetailsOpen.Provider>
  );
}

export function DetailsChevron({
  down,
  className,
}: {
  down?: boolean;
  className?: string;
}) {
  return (
    <ExpandChevron
      open={React.useContext(DetailsOpen)}
      down={down}
      className={className}
    />
  );
}
