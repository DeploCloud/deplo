"use client";

import * as React from "react";
import {
  Clock,
  Globe,
  Home,
  Rows3,
  Sparkles,
  Volume2,
  type LucideIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SlidingButtonGroup } from "@/components/ui/sliding-button-group";
import { Switch } from "@/components/ui/switch";
import { useTheme, type Theme } from "@/components/theme-provider";
import { cn } from "@/lib/utils";

const THEMES: { value: Theme; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "Auto" },
];

// A thumbnail paints the theme it stands for, whatever the page's own theme is.
const PALETTE = {
  light: {
    bg: "#ffffff",
    side: "#fafafa",
    line: "#e4e4e7",
    soft: "#f4f4f5",
    ink: "#0a0a0a",
  },
  dark: {
    bg: "#000000",
    side: "#0a0a0a",
    line: "#2a2a2a",
    soft: "#161616",
    ink: "#ededed",
  },
};

const noSubscribe = () => () => {};

export function PreferencesPanel() {
  return (
    <div className="max-w-3xl space-y-7">
      <Group
        title="Appearance"
        foot="Auto follows your system. Saved in this browser only."
      >
        <div className="p-5">
          <ThemePicker />
        </div>
      </Group>
      <Group title="Language and region">
        <Row icon={Globe} title="Language" control={<Soon value="English" />} />
        <Row
          icon={Clock}
          title="Time format"
          control={<Soon value="24-hour" />}
        />
      </Group>
      <Group title="Interface">
        <Row icon={Rows3} title="Density" control={<DensitySoon />} />
        <Row
          icon={Sparkles}
          title="Reduce motion"
          control={
            <Switch disabled checked={false} aria-label="Reduce motion" />
          }
        />
        <Row
          icon={Home}
          title="Start page"
          control={<Soon value="Overview" />}
        />
      </Group>
      <Group title="Sounds">
        <Row
          icon={Volume2}
          title="Deploy sounds"
          sub="A short sound when a deploy finishes"
          control={
            <Switch disabled checked={false} aria-label="Deploy sounds" />
          }
        />
      </Group>
    </div>
  );
}

function ThemePicker() {
  const { theme, setTheme } = useTheme();
  // The server only knows the resolved colour, so no choice is marked until hydration.
  const hydrated = React.useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  return (
    <div
      role="group"
      aria-label="Appearance"
      className="grid grid-cols-3 gap-3 sm:flex sm:gap-5"
    >
      {THEMES.map(({ value, label }) => {
        const on = hydrated && theme === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            onClick={() => setTheme(value)}
            className="group flex cursor-pointer flex-col items-center gap-2 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={cn(
                "w-full rounded-[11px] p-[3px] ring-2 transition-colors sm:w-auto",
                on
                  ? "ring-foreground"
                  : "ring-transparent group-hover:ring-border",
              )}
            >
              <ThemeThumb value={value} />
            </span>
            <span
              className={cn(
                "text-sm font-medium",
                on ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ThemeThumb({ value }: { value: Theme }) {
  return (
    <span className="relative block aspect-[11/7] w-full overflow-hidden rounded-lg border border-border sm:w-[132px]">
      {value === "system" ? (
        <>
          <MiniWindow mode="light" />
          <span
            className="absolute inset-0"
            style={{ clipPath: "polygon(55% 0, 100% 0, 100% 100%, 45% 100%)" }}
          >
            <MiniWindow mode="dark" />
          </span>
        </>
      ) : (
        <MiniWindow mode={value} />
      )}
    </span>
  );
}

function MiniWindow({ mode }: { mode: "light" | "dark" }) {
  const p = PALETTE[mode];
  const bar = (className: string, background: string) => (
    <span
      className={cn("block rounded-full", className)}
      style={{ background }}
    />
  );
  return (
    <span
      aria-hidden
      className="absolute inset-0 flex"
      style={{ background: p.bg }}
    >
      <span
        className="flex w-[30%] flex-col gap-1.5 p-2"
        style={{ background: p.side, borderRight: `1px solid ${p.line}` }}
      >
        {bar("h-1.5 w-4/5", p.ink)}
        {bar("mt-1 h-1 w-full", p.line)}
        {bar("h-1 w-3/5", p.line)}
        {bar("h-1 w-4/5", p.line)}
      </span>
      <span className="flex flex-1 flex-col gap-1.5 p-2">
        {bar("h-1.5 w-1/2", p.ink)}
        <span className="grid flex-1 grid-cols-2 gap-1.5">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className="rounded-[4px]"
              style={{ background: p.soft, border: `1px solid ${p.line}` }}
            />
          ))}
        </span>
      </span>
    </span>
  );
}

function Group({
  title,
  foot,
  children,
}: {
  title: string;
  foot?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-sm font-semibold">{title}</h2>
      <Card className="divide-y divide-border">{children}</Card>
      {foot && <p className="px-1 text-xs text-muted-foreground">{foot}</p>}
    </section>
  );
}

function Row({
  icon: Icon,
  title,
  sub,
  control,
}: {
  icon: LucideIcon;
  title: string;
  sub?: string;
  control: React.ReactNode;
}) {
  return (
    <div className="flex min-h-14 items-center gap-3 px-4 py-3 sm:px-5">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-secondary text-foreground">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{title}</span>
          <Badge variant="muted" className="whitespace-nowrap">
            Coming soon
          </Badge>
        </div>
        {sub && <div className="text-sm text-muted-foreground">{sub}</div>}
      </div>
      <div className="flex shrink-0 items-center">{control}</div>
    </div>
  );
}

function Soon({ value }: { value: string }) {
  return (
    <Select value={value} disabled>
      <SelectTrigger className="w-36" aria-label={value}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={value}>{value}</SelectItem>
      </SelectContent>
    </Select>
  );
}

function DensitySoon() {
  return (
    <SlidingButtonGroup aria-label="Density">
      {["Comfortable", "Compact"].map((label, i) => (
        <button
          key={label}
          type="button"
          disabled
          aria-pressed={i === 0}
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50",
            i === 0 ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </SlidingButtonGroup>
  );
}
