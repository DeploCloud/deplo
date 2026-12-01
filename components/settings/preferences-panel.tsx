"use client";

import * as React from "react";
import {
  Check,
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
    mute: "#d4d4d8",
  },
  dark: {
    bg: "#000000",
    side: "#0a0a0a",
    line: "#262626",
    soft: "#161616",
    ink: "#ededed",
    mute: "#3f3f46",
  },
};

const noSubscribe = () => () => {};

export function PreferencesPanel() {
  return (
    <div className="space-y-7">
      <section className="space-y-2">
        <h2 className="px-1 text-sm font-semibold">Appearance</h2>
        <ThemePicker />
        <p className="px-1 text-xs text-muted-foreground">
          Auto follows your system. Saved in this browser only.
        </p>
      </section>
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
            <Switch
              disabled
              checked={false}
              className="disabled:opacity-100"
              aria-label="Reduce motion"
            />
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
            <Switch
              disabled
              checked={false}
              className="disabled:opacity-100"
              aria-label="Deploy sounds"
            />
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
      className="grid grid-cols-3 gap-3 sm:gap-4"
    >
      {THEMES.map(({ value, label }) => {
        const on = hydrated && theme === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            onClick={() => setTheme(value)}
            className={cn(
              "cursor-pointer overflow-hidden rounded-xl border bg-card text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on
                ? "border-foreground ring-1 ring-foreground"
                : "border-border hover:border-muted-foreground",
            )}
          >
            <span className="block border-b border-border">
              <ThemeThumb value={value} />
            </span>
            <span className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-4 sm:py-3">
              <span
                className={cn(
                  "text-sm font-medium",
                  on ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {label}
              </span>
              <span
                className={cn(
                  "grid size-5 place-items-center rounded-full border",
                  on
                    ? "border-foreground bg-foreground text-background"
                    : "border-border",
                )}
              >
                {on && <Check className="size-3" strokeWidth={3} />}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ThemeThumb({ value }: { value: Theme }) {
  const clip = React.useId();
  return (
    <svg viewBox="0 0 220 140" aria-hidden className="block h-auto w-full">
      {value === "system" ? (
        <>
          <defs>
            <clipPath id={clip}>
              <polygon points="121,0 220,0 220,140 99,140" />
            </clipPath>
          </defs>
          <MiniWindow mode="light" />
          <g clipPath={`url(#${clip})`}>
            <MiniWindow mode="dark" />
          </g>
        </>
      ) : (
        <MiniWindow mode={value} />
      )}
    </svg>
  );
}

function MiniWindow({ mode }: { mode: "light" | "dark" }) {
  const p = PALETTE[mode];
  return (
    <g>
      <rect width="220" height="140" fill={p.bg} />
      <rect width="64" height="140" fill={p.side} />
      <rect x="64" width="1" height="140" fill={p.line} />
      <rect x="10" y="12" width="34" height="6" rx="3" fill={p.ink} />
      {[44, 30, 40, 26].map((w, i) => (
        <rect
          key={i}
          x="10"
          y={30 + i * 10}
          width={w}
          height="4"
          rx="2"
          fill={p.mute}
        />
      ))}
      <rect x="76" y="12" width="58" height="6" rx="3" fill={p.ink} />
      {[0, 1, 2, 3].map((i) => {
        const x = 76 + (i % 2) * 70;
        const y = 28 + Math.floor(i / 2) * 55;
        return (
          <g key={i}>
            <rect
              x={x}
              y={y}
              width="62"
              height="47"
              rx="6"
              fill={p.soft}
              stroke={p.line}
            />
            <rect
              x={x + 8}
              y={y + 9}
              width="28"
              height="4"
              rx="2"
              fill={p.mute}
            />
          </g>
        );
      })}
    </g>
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
    <div
      aria-disabled
      className="flex min-h-14 items-center gap-3 px-4 py-3 opacity-50 sm:px-5"
    >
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
      <SelectTrigger className="w-36 disabled:opacity-100" aria-label={value}>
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
            "rounded-md px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed",
            i === 0 ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </SlidingButtonGroup>
  );
}
