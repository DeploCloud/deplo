"use client";

import type * as React from "react";
import Link from "@/components/ui/link";
import { ArrowRight, LayoutTemplate } from "lucide-react";

import { AdvancedSection } from "@/components/apps/wizard/advanced-section";
import { BetaChip } from "@/components/shared/beta-chip";
import { veilProps } from "@/components/templates/veil";
import { SOURCE_TABS, type SourceTab } from "@/components/apps/source-tabs";
import type { DeploySource } from "@/lib/types/app";
import { cn } from "@/lib/utils";

export function SourceTiles({
  value,
  onSelect,
  templatesHref,
}: {
  value: DeploySource | null;
  onSelect: (source: DeploySource) => void;
  templatesHref: string;
}) {
  const [github, ...others] = SOURCE_TABS;
  const tile = (tab: SourceTab, size: "lg" | "sm") => (
    <SourceTile
      key={tab.id}
      tab={tab}
      size={size}
      selected={value === tab.id}
      onSelect={() => onSelect(tab.id)}
    />
  );
  return (
    <div role="radiogroup" aria-label="Source" className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {tile(github, "lg")}
        <TemplateTile href={templatesHref} />
      </div>
      <AdvancedSection
        label="Other ways to deploy"
        summary={others.map((t) => t.label).join(", ")}
        defaultOpen={others.some((t) => t.id === value)}
        className="grid gap-2 space-y-0 p-2 sm:grid-cols-2"
      >
        {others.map((tab) => tile(tab, "sm"))}
      </AdvancedSection>
    </div>
  );
}

function TemplateTile({ href }: { href: string }) {
  const veil = veilProps({ tone: "dark" }, "hover");
  return (
    <Link
      href={href}
      className={cn(
        "group flex flex-col items-start gap-3 rounded-lg border border-border p-4 transition-colors hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:outline-none",
        veil.className,
      )}
    >
      <MarkBox size="lg">
        <LayoutTemplate className="size-5.5" />
      </MarkBox>
      <span className="w-full min-w-0">
        <span className="flex items-center gap-2 text-base font-medium">
          Template
          <ArrowRight className="size-4 text-muted-foreground transition-colors group-hover:text-foreground" />
        </span>
        <span className="mt-1 line-clamp-2 min-h-[2lh] text-xs leading-snug text-muted-foreground">
          Start from a ready-made app.
        </span>
      </span>
    </Link>
  );
}

function MarkBox({
  size,
  children,
}: {
  size: "sm" | "lg";
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg bg-surface-strong text-foreground ring-1 ring-border",
        size === "lg" ? "size-11" : "size-9",
      )}
    >
      {children}
    </span>
  );
}

export function SourceMark({
  tab,
  size = "sm",
}: {
  tab: SourceTab;
  size?: "sm" | "lg";
}) {
  const Icon = tab.icon;
  return (
    <MarkBox size={size}>
      <Icon className={size === "lg" ? "size-5.5" : "size-4.5"} />
    </MarkBox>
  );
}

function SourceTile({
  tab,
  size,
  selected,
  onSelect,
}: {
  tab: SourceTab;
  size: "lg" | "sm";
  selected: boolean;
  onSelect: () => void;
}) {
  const lg = size === "lg";
  const veil = veilProps(tab.veil, selected ? "on" : "hover");
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      style={veil.style}
      className={cn(
        "flex flex-col items-start rounded-lg border text-left transition-colors",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:outline-none",
        lg ? "gap-3 p-4" : "gap-2 p-3",
        selected
          ? "border-primary ring-1 ring-primary/60"
          : "border-border hover:border-foreground/20",
        veil.className,
      )}
    >
      <SourceMark tab={tab} size={size} />
      <span className="w-full min-w-0">
        <span
          className={cn(
            "flex items-center gap-2 font-medium",
            lg ? "text-base" : "text-sm",
          )}
        >
          {tab.label}
          {tab.id === "git" && <BetaChip />}
        </span>
        <span className="mt-1 line-clamp-2 min-h-[2lh] text-xs leading-snug text-muted-foreground">
          {tab.blurb}
        </span>
      </span>
    </button>
  );
}
