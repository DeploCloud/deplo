"use client";

import * as React from "react";
import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { cn } from "@/lib/utils";
import {
  Accordion,
  AccordionItem,
  useAccordionItemOpen,
} from "@/components/ui/accordion";
import { ExpandChevron } from "@/components/motion/expand-chevron";
import { Collapse } from "@/components/shared/collapse";

export function DetailRows({
  value,
  onValueChange,
  className,
  children,
}: {
  value?: string[];
  onValueChange?: (value: string[]) => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Accordion
      type="multiple"
      value={value}
      onValueChange={onValueChange}
      className={className}
    >
      {children}
    </Accordion>
  );
}

// The whole row opens it; a button inside `meta` stays its own click.
// Always mounted, so a closed section keeps its state (a live log keeps polling).
export function DetailRow({
  value,
  title,
  meta,
  className,
  children,
}: {
  value: string;
  title: React.ReactNode;
  meta?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <AccordionItem value={value} className="last:border-b-0">
      <AccordionPrimitive.Header className="relative flex items-center gap-3 px-5 py-4 hover:bg-surface">
        <AccordionPrimitive.Trigger className="group flex flex-1 cursor-pointer items-center gap-3 text-left text-sm font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">
          <RowChevron />
          {title}
        </AccordionPrimitive.Trigger>
        {meta && (
          <span className="pointer-events-none flex items-center gap-3 text-sm [&_button]:pointer-events-auto [&_button]:relative">
            {meta}
          </span>
        )}
      </AccordionPrimitive.Header>
      <AccordionPrimitive.Content forceMount>
        <RowBody className={cn("border-t border-border", className)}>
          {children}
        </RowBody>
      </AccordionPrimitive.Content>
    </AccordionItem>
  );
}

function RowChevron() {
  return (
    <ExpandChevron
      open={useAccordionItemOpen()}
      className="size-4 shrink-0 text-muted-foreground"
    />
  );
}

function RowBody({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  return (
    <Collapse open={useAccordionItemOpen()} className={className}>
      {children}
    </Collapse>
  );
}
