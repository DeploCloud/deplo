"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";
import { overlayAutoFocus } from "@/components/ui/overlay-autofocus";
import { MENU_CLOSING, MENU_SURFACE } from "@/components/ui/menu-styles";
import { presenceRoot } from "@/components/motion/presence-root";
import { POP } from "@/components/motion/presets";

const { Root: Popover, useOpen: usePopoverOpen } = presenceRoot(
  PopoverPrimitive.Root,
);
const PopoverTrigger = PopoverPrimitive.Trigger;
const PopoverAnchor = PopoverPrimitive.Anchor;

const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(
  (
    {
      className,
      children,
      align = "center",
      sideOffset = 4,
      onOpenAutoFocus,
      ...props
    },
    ref,
  ) => {
    const contentRef = React.useRef<HTMLDivElement | null>(null);
    const open = usePopoverOpen();
    return (
      <AnimatePresence>
        {open && (
          <PopoverPrimitive.Portal forceMount>
            <PopoverPrimitive.Content
              forceMount
              asChild
              ref={(node) => {
                contentRef.current = node;
                if (typeof ref === "function") ref(node);
                else if (ref) ref.current = node;
              }}
              align={align}
              sideOffset={sideOffset}
              onOpenAutoFocus={(event) => {
                onOpenAutoFocus?.(event);
                overlayAutoFocus(event, contentRef.current);
              }}
              {...props}
            >
              <motion.div
                className={cn(
                  "z-50 w-72 origin-(--radix-popover-content-transform-origin) outline-none",
                  MENU_CLOSING,
                  MENU_SURFACE,
                  "p-4",
                  className,
                )}
                {...POP}
              >
                {children}
              </motion.div>
            </PopoverPrimitive.Content>
          </PopoverPrimitive.Portal>
        )}
      </AnimatePresence>
    );
  },
);
PopoverContent.displayName = PopoverPrimitive.Content.displayName;

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor };
