"use client";

import * as React from "react";
import type { SlotName } from "@deplocloud/sdk/manifest";
import { ChevronDown, Puzzle } from "lucide-react";
import { useTranslations } from "next-intl";

import { ExtensionIcon } from "@/components/layout/extension-pages";
import { TimeSeriesChart } from "@/components/monitoring/time-series-chart";
import { Collapse } from "@/components/shared/collapse";
import { RowActions } from "@/components/shared/row-actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import Link from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import type { ExtensionSlot } from "@/lib/data/extensions/slots";
import { cn } from "@/lib/utils";
import { pageHref } from "./page-href";
import { slotIcon, useSlotActions, type SlotOn } from "./slot-actions";
import { SlotBadge, toneText } from "./slot-chips";
import { useSlots } from "./slot-context";

// More than these would push Deplo's own content off the screen.
const OPEN_ROWS = 3;
const OPEN_CHARTS = 2;

/** A card with a row for each extension: its badge, its facts and its buttons. */
export function SlotPanel({
  slot,
  id,
  on,
}: {
  slot: SlotName;
  id: string;
  on: SlotOn;
}) {
  const slots = useSlots(slot, id);
  if (slots.length === 0) return null;
  const row = (s: ExtensionSlot) => (
    <SlotRow key={s.installationId} slot={s} on={on} />
  );
  return (
    <Card className="divide-y divide-border">
      {slots.slice(0, OPEN_ROWS).map(row)}
      <Others count={slots.length - OPEN_ROWS}>
        <div className="divide-y divide-border">
          {slots.slice(OPEN_ROWS).map(row)}
        </div>
      </Others>
    </Card>
  );
}

function Others({
  count,
  children,
}: {
  count: number;
  children: React.ReactNode;
}) {
  const t = useTranslations("app.extensions");
  const [open, setOpen] = React.useState(false);
  if (count <= 0) return null;
  return (
    <div>
      <Collapse open={open}>{children}</Collapse>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          "flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-xs text-muted-foreground hover:text-foreground",
          open && "border-t border-border",
        )}
      >
        <ChevronDown
          className={cn("size-3.5 transition-transform", open && "rotate-180")}
        />
        {open ? t("less") : t("more", { count })}
      </button>
    </div>
  );
}

function SlotTitle({ slot, on }: { slot: ExtensionSlot; on: SlotOn }) {
  return (
    <>
      <ExtensionIcon
        url={slot.iconUrl}
        className="size-4 shrink-0 text-muted-foreground"
      />
      <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        {slot.page ? (
          <Link
            href={pageHref(slot.page, on)}
            className="truncate font-medium hover:underline"
          >
            {slot.title}
          </Link>
        ) : (
          <span className="truncate font-medium">{slot.title}</span>
        )}
        <SlotBadge badge={slot.badge} />
      </div>
    </>
  );
}

function SlotRow({ slot, on }: { slot: ExtensionSlot; on: SlotOn }) {
  const { act, running } = useSlotActions();
  return (
    <div className="px-4 py-3">
      <div className="flex min-h-8 items-center gap-3">
        <SlotTitle slot={slot} on={on} />
        <RowActions
          title={slot.title}
          min={1}
          actions={slot.actions.map((a) => ({
            label: a.label,
            icon: slotIcon(a),
            disabled: running !== null,
            onSelect: () => act(slot, a, on),
          }))}
        >
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            {slot.actions.map((a) => {
              const Icon = slotIcon(a);
              return (
                <Button
                  key={"fn" in a ? a.fn : a.page.path}
                  size="sm"
                  variant="outline"
                  disabled={running !== null}
                  onClick={() => act(slot, a, on)}
                >
                  {running === a ? <Spinner /> : <Icon />}
                  {a.label}
                </Button>
              );
            })}
          </div>
        </RowActions>
      </div>
      {slot.rows.length > 0 && (
        <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 ps-7 text-xs">
          {slot.rows.map((r) => (
            <div key={r.label} className="flex gap-1.5">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd
                className={cn(
                  "tabular-nums",
                  r.tone !== "neutral" && toneText(r.tone),
                )}
              >
                {r.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** The button extensions add to a toolbar: one extension's own, or one menu for several. */
export function SlotButtons({
  slot,
  id,
  on,
  align = "end",
}: {
  slot: SlotName;
  id: string;
  on: SlotOn;
  align?: "start" | "end";
}) {
  const t = useTranslations("app.extensions");
  const { act, running } = useSlotActions();
  const slots = useSlots(slot, id);
  const items = slots.flatMap((s) => s.actions.map((a) => ({ s, a })));
  if (items.length === 0) return null;
  if (items.length === 1) {
    const [{ s, a }] = items;
    return (
      <Button
        size="sm"
        variant="outline"
        aria-label={a.label}
        disabled={running !== null}
        onClick={() => act(s, a, on)}
      >
        {running === a ? (
          <Spinner />
        ) : (
          <ExtensionIcon url={s.iconUrl} className="size-4 shrink-0" />
        )}
        <span className="max-md:hidden">{a.label}</span>
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          aria-label={t("menu")}
          disabled={running !== null}
        >
          {running ? <Spinner /> : <Puzzle className="size-4" />}
          <span className="max-md:hidden">{t("menu")}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="w-64 md:max-h-80 md:overflow-y-auto"
      >
        <SlotMenuItems slot={slot} id={id} on={on} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What extensions add to a menu of Deplo's, after its own entries. */
export function SlotMenuItems({
  slot,
  id,
  on,
}: {
  slot: SlotName;
  id?: string;
  on?: SlotOn;
}) {
  const { act, running } = useSlotActions();
  return useSlots(slot, id).flatMap((s) =>
    s.actions.map((a) => (
      <DropdownMenuItem
        key={`${s.installationId} ${"fn" in a ? a.fn : a.page.path}`}
        title={s.name}
        disabled={running !== null}
        onSelect={() => act(s, a, on)}
      >
        <ExtensionIcon
          url={s.iconUrl}
          className="size-4 shrink-0 max-md:size-5"
        />
        <span className="truncate">{a.label}</span>
      </DropdownMenuItem>
    )),
  );
}

/** A chart for each extension that drew one. */
export function SlotCharts({ id, on }: { id: string; on: SlotOn }) {
  const slots = useSlots("app.monitoring", id);
  if (slots.length === 0) return null;
  const chart = (s: ExtensionSlot) => (
    <Card key={s.installationId} className="space-y-3 p-4">
      <div className="flex items-center gap-3">
        <SlotTitle slot={s} on={on} />
      </div>
      {s.points.length > 1 && (
        <TimeSeriesChart
          height={160}
          unit="count"
          gapMs={Infinity}
          windowMs={Math.max(s.points.at(-1)!.at - s.points[0].at, 1)}
          points={s.points.map((p) => ({ ts: p.at, values: { v: p.value } }))}
          legend={false}
          series={[
            { key: "v", label: s.title, color: "var(--chart-1)", fill: true },
          ]}
          ariaLabel={s.title}
        />
      )}
    </Card>
  );
  return (
    <div className="space-y-3">
      {slots.slice(0, OPEN_CHARTS).map(chart)}
      <Others count={slots.length - OPEN_CHARTS}>
        <div className="space-y-3">{slots.slice(OPEN_CHARTS).map(chart)}</div>
      </Others>
    </div>
  );
}
