"use client";

import * as React from "react";

import { Collapse } from "@/components/shared/collapse";
import { ChangedDot } from "@/components/shared/save-bar/save-bar";
import { FieldLabel } from "@/components/ui/info-tip";
import type { DocsTopic } from "@/lib/docs";
import { cn } from "@/lib/utils";

type Named = {
  id?: string;
  title: React.ReactNode;
  badge?: React.ReactNode;
  info?: React.ReactNode;
  docs?: DocsTopic;
  htmlFor?: string;
  changed?: boolean;
};

function Name({ title, badge, info, docs, htmlFor, changed = false }: Named) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <FieldLabel htmlFor={htmlFor} info={info} docs={docs}>
        {title}
      </FieldLabel>
      {badge}
      <ChangedDot show={changed} />
    </div>
  );
}

// Only a problem gets a line of its own: how a setting works is in its tip.
function Note({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  // What it last said, so the text holds still while it closes.
  const [last, setLast] = React.useState(children);
  if (children && children !== last) setLast(children);
  return (
    <Collapse open={Boolean(children)}>
      <p
        className={cn(
          "max-w-md pb-2 text-sm text-balance text-muted-foreground",
          className,
        )}
      >
        {children || last}
      </p>
    </Collapse>
  );
}

/** One of the panel's addresses: an icon, its name and its control on a line. */
export function TileRow({
  icon: Icon,
  control,
  note,
  children,
  ...name
}: Named & {
  icon: React.ComponentType<{ className?: string }>;
  control?: React.ReactNode;
  note?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div id={name.id} className="scroll-mt-20">
      <div className="flex min-h-14 items-center gap-3 sm:gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground">
          <Icon className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <Name {...name} />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">{control}</div>
      </div>
      <Note className="ps-13 sm:ps-14">{note}</Note>
      {children}
    </div>
  );
}

/** A name over its field. */
export function StackField({
  className,
  children,
  ...name
}: Named & { className?: string; children: React.ReactNode }) {
  return (
    <div id={name.id} className={cn("min-w-0 scroll-mt-20", className)}>
      <div className="mb-1.5">
        <Name {...name} />
      </div>
      {children}
    </div>
  );
}

export function ToggleRow({
  control,
  note,
  children,
  ...name
}: Named & {
  control: React.ReactNode;
  note?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div id={name.id} className="min-w-0 scroll-mt-20">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <Name {...name} />
        <div className="flex shrink-0 items-center gap-1.5">{control}</div>
      </div>
      <Note>{note}</Note>
      {children}
    </div>
  );
}
