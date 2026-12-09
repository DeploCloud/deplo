"use client";

import * as React from "react";

type OpenControl = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
};

// A Radix Root that tells its content whether it is open, so the content can stay mounted
// (forceMount) inside AnimatePresence and play its exit before it goes.
export function presenceRoot<P extends OpenControl>(
  Primitive: React.ComponentType<P>,
) {
  const Open = React.createContext(false);
  function Root({ open: openProp, defaultOpen, onOpenChange, ...props }: P) {
    const [uncontrolled, setUncontrolled] = React.useState(
      defaultOpen ?? false,
    );
    const open = openProp ?? uncontrolled;
    return (
      <Open.Provider value={open}>
        <Primitive
          {...(props as P)}
          open={open}
          onOpenChange={(next: boolean) => {
            if (openProp === undefined) setUncontrolled(next);
            onOpenChange?.(next);
          }}
        />
      </Open.Provider>
    );
  }
  function useOpen() {
    return React.useContext(Open);
  }
  return { Root, useOpen };
}
