"use client";

import * as React from "react";
import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";
import { ExpandChevron } from "@/components/motion/expand-chevron";
import { EXPAND } from "@/components/motion/presets";

type Value = string | string[] | undefined;
const OpenValues = React.createContext<string[]>([]);
const ItemOpen = React.createContext(false);

// Radix's Root, plus which items are open, so an item's content can animate its height out.
const Accordion = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Root>
>((props, ref) => {
  const { value, defaultValue, onValueChange } = props as {
    value?: Value;
    defaultValue?: Value;
    onValueChange?: (value: Value) => void;
  };
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue);
  const current = value ?? uncontrolled;
  const open = current === undefined ? [] : [current].flat();
  const root = {
    ...props,
    value: current,
    onValueChange: (next: Value) => {
      if (value === undefined) setUncontrolled(next);
      onValueChange?.(next);
    },
  } as React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Root>;
  return (
    <OpenValues.Provider value={open}>
      <AccordionPrimitive.Root ref={ref} {...root} />
    </OpenValues.Provider>
  );
});
Accordion.displayName = AccordionPrimitive.Root.displayName;

/** Whether the AccordionItem around it is open. */
function useAccordionItemOpen() {
  return React.useContext(ItemOpen);
}

const AccordionItem = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Item>
>(({ className, ...props }, ref) => (
  <ItemOpen.Provider value={React.useContext(OpenValues).includes(props.value)}>
    <AccordionPrimitive.Item
      ref={ref}
      className={cn("border-b border-border", className)}
      {...props}
    />
  </ItemOpen.Provider>
));
AccordionItem.displayName = "AccordionItem";

const AccordionTrigger = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
  <AccordionPrimitive.Header className="flex">
    <AccordionPrimitive.Trigger
      ref={ref}
      className={cn(
        "flex flex-1 cursor-pointer items-center justify-between py-4 text-sm font-medium hover:underline",
        className,
      )}
      {...props}
    >
      {children}
      <ExpandChevron
        open={useAccordionItemOpen()}
        down
        className="size-4 shrink-0 text-muted-foreground"
      />
    </AccordionPrimitive.Trigger>
  </AccordionPrimitive.Header>
));
AccordionTrigger.displayName = AccordionPrimitive.Trigger.displayName;

const AccordionContent = React.forwardRef<
  React.ElementRef<typeof AccordionPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof AccordionPrimitive.Content>
>(({ className, children, ...props }, ref) => {
  const open = useAccordionItemOpen();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <AccordionPrimitive.Content forceMount asChild ref={ref} {...props}>
          <motion.div
            className="overflow-hidden text-sm"
            initial={{ height: 0 }}
            animate={{ height: "auto" }}
            exit={{ height: 0 }}
            transition={EXPAND}
          >
            <div className={cn("pt-0 pb-4 text-muted-foreground", className)}>
              {children}
            </div>
          </motion.div>
        </AccordionPrimitive.Content>
      )}
    </AnimatePresence>
  );
});
AccordionContent.displayName = AccordionPrimitive.Content.displayName;

export {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
  useAccordionItemOpen,
};
