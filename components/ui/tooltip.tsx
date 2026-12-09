"use client";

import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";
import { isOverlayAutoFocusing } from "@/components/ui/overlay-autofocus";
import { presenceRoot } from "@/components/motion/presence-root";
import { POP } from "@/components/motion/presets";

const TooltipProvider = TooltipPrimitive.Provider;
const { Root: Tooltip, useOpen: useTooltipOpen } = presenceRoot(
  TooltipPrimitive.Root,
);

function keyboardOnlyTooltipFocus(event: React.FocusEvent<HTMLElement>) {
  if (isOverlayAutoFocusing() || !event.currentTarget.matches(":focus-visible"))
    event.preventDefault();
}

const TooltipTrigger = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Trigger>
>(({ onFocus, ...props }, ref) => (
  <TooltipPrimitive.Trigger
    ref={ref}
    onFocus={(event) => {
      onFocus?.(event);
      if (!event.defaultPrevented) keyboardOnlyTooltipFocus(event);
    }}
    {...props}
  />
));
TooltipTrigger.displayName = TooltipPrimitive.Trigger.displayName;

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 6, children, ...props }, ref) => {
  const open = useTooltipOpen();
  return (
    <AnimatePresence>
      {open && (
        <TooltipPrimitive.Portal forceMount>
          <TooltipPrimitive.Content
            forceMount
            asChild
            ref={ref}
            sideOffset={sideOffset}
            {...props}
          >
            <motion.div
              className={cn(
                "z-50 max-w-xs origin-(--radix-tooltip-content-transform-origin) overflow-hidden rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md",
                className,
              )}
              {...POP}
            >
              {children}
            </motion.div>
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      )}
    </AnimatePresence>
  );
});
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

function SimpleTooltip({
  content,
  children,
  side = "top",
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>{content}</TooltipContent>
    </Tooltip>
  );
}

// A disabled button takes no pointer events, so the reason hangs on a wrapper around it.
function DisabledTip({
  content,
  children,
}: {
  content: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!content) return children;
  return (
    <SimpleTooltip content={content}>
      <span className="inline-flex cursor-not-allowed">{children}</span>
    </SimpleTooltip>
  );
}

function MenuSubTooltip({
  Sub,
  SubTrigger,
  SubContent,
  content,
  trigger,
  children,
  side = "left",
  subTriggerClassName,
  subContentClassName,
}: {
  Sub: React.ElementType;
  SubTrigger: React.ElementType;
  SubContent: React.ElementType;
  content: React.ReactNode;
  trigger: React.ReactNode;
  children: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  subTriggerClassName?: string;
  subContentClassName?: string;
}) {
  const [subOpen, setSubOpen] = React.useState(false);
  const [tipOpen, setTipOpen] = React.useState(false);
  return (
    <Sub onOpenChange={setSubOpen}>
      <Tooltip open={tipOpen && !subOpen} onOpenChange={setTipOpen}>
        <TooltipTrigger asChild>
          <SubTrigger className={subTriggerClassName}>{trigger}</SubTrigger>
        </TooltipTrigger>
        <TooltipContent side={side}>{content}</TooltipContent>
      </Tooltip>
      <SubContent className={subContentClassName}>{children}</SubContent>
    </Sub>
  );
}

export {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
  SimpleTooltip,
  DisabledTip,
  MenuSubTooltip,
};
