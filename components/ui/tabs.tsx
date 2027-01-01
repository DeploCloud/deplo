"use client";

import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/utils";
import { fadeMask, useEdgeFade } from "@/components/ui/scroll-fade";
import {
  useSlidingRect,
  SlidingBackground,
  SlidingUnderline,
  SLIDING_ITEM_FOCUS,
} from "@/components/ui/sliding-underline";

const Tabs = TabsPrimitive.Root;

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> & {
    indicatorClassName?: string;
  }
>(({ className, children, indicatorClassName, ...props }, ref) => {
  const listRef =
    React.useRef<React.ElementRef<typeof TabsPrimitive.List>>(null);
  React.useImperativeHandle(ref, () => listRef.current!, []);
  const rect = useSlidingRect(
    listRef,
    () =>
      listRef.current?.querySelector<HTMLElement>('[data-state="active"]') ??
      null,
    [],
    true,
  );
  return (
    <TabsPrimitive.List
      ref={listRef}
      className={cn(
        "relative isolate inline-flex h-9 items-center justify-center gap-1 text-muted-foreground max-md:h-11",
        className,
      )}
      {...props}
    >
      <SlidingBackground
        rect={rect}
        className={cn("rounded-md bg-accent", indicatorClassName)}
      />
      {children}
    </TabsPrimitive.List>
  );
});
TabsList.displayName = TabsPrimitive.List.displayName;

// Radix focuses the tab from code on a click, which the browser shows as keyboard focus: a ring.
export function focusQuietly(
  e: Pick<
    React.MouseEvent<HTMLButtonElement>,
    "button" | "ctrlKey" | "currentTarget"
  >,
) {
  if (e.button === 0 && !e.ctrlKey)
    e.currentTarget.focus({ focusVisible: false, preventScroll: true });
}

const TRIGGER_ICON = "gap-2 [&_svg]:size-4 [&_svg]:shrink-0";

const triggerClass =
  "inline-flex cursor-pointer items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap max-md:h-10 max-md:px-3.5 max-md:text-[15px] text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50 data-[state=active]:text-foreground";

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, onMouseDown, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    onMouseDown={(e) => {
      onMouseDown?.(e);
      focusQuietly(e);
    }}
    className={cn(
      triggerClass,
      SLIDING_ITEM_FOCUS,
      "relative z-10",
      TRIGGER_ICON,
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

function SegmentedTabsList({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) {
  return (
    <TabsList
      className={cn(
        // max-md:h-auto beats the plain list's phone height, which its taller triggers would overflow.
        "grid h-auto w-full auto-cols-fr grid-flow-col items-center rounded-lg border border-border bg-surface p-1 max-md:h-auto",
        className,
      )}
      indicatorClassName="bg-background shadow-sm"
      {...props}
    />
  );
}
SegmentedTabsList.displayName = "SegmentedTabsList";

const SegmentedTabsTrigger = TabsTrigger;

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      "mt-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
      className,
    )}
    {...props}
  />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;

function UnderlineTabsList({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) {
  const listRef =
    React.useRef<React.ElementRef<typeof TabsPrimitive.List>>(null);
  const rect = useSlidingRect(
    listRef,
    () =>
      listRef.current?.querySelector<HTMLElement>('[data-state="active"]') ??
      null,
    [],
    true,
  );
  // A link to a later tab must not leave it scrolled out of a narrow bar.
  React.useEffect(() => {
    const list = listRef.current;
    if (!list || !rect) return;
    const right = rect.left + rect.width;
    if (right > list.scrollLeft + list.clientWidth)
      list.scrollLeft = right - list.clientWidth;
    else if (rect.left < list.scrollLeft) list.scrollLeft = rect.left;
  }, [rect]);
  const { edges, onScroll } = useEdgeFade(listRef);
  return (
    // The line sits outside the scroller, or the edge fade would take it too.
    <div className="min-w-0 border-b border-border">
      <TabsPrimitive.List
        ref={listRef}
        onScroll={onScroll}
        style={fadeMask(edges.left, edges.right)}
        className={cn(
          "relative scrollbar-none flex h-12 items-center gap-1 overflow-x-auto bg-transparent p-0",
          className,
        )}
        {...props}
      >
        {children}
        <SlidingUnderline rect={rect} />
      </TabsPrimitive.List>
    </div>
  );
}
UnderlineTabsList.displayName = "UnderlineTabsList";

const underlineTabClass =
  "inline-flex h-12 cursor-pointer items-center justify-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[state=active]:text-foreground";

const UnderlineTabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, onMouseDown, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    onMouseDown={(e) => {
      onMouseDown?.(e);
      focusQuietly(e);
    }}
    className={cn(
      underlineTabClass,
      SLIDING_ITEM_FOCUS,
      TRIGGER_ICON,
      className,
    )}
    {...props}
  />
));
UnderlineTabsTrigger.displayName = "UnderlineTabsTrigger";

export {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  SegmentedTabsList,
  SegmentedTabsTrigger,
  UnderlineTabsList,
  UnderlineTabsTrigger,
};
