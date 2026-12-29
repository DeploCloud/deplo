"use client";

import type { SlotName } from "@deplocloud/sdk/manifest";
import { useTranslations } from "next-intl";

import { ExtensionIcon } from "@/components/layout/extension-pages";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import Link from "@/components/ui/link";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SimpleTooltip } from "@/components/ui/tooltip";
import type { BadgeTone, ExtensionSlot } from "@/lib/data/extensions/slots";
import { cn } from "@/lib/utils";
import { pageHref } from "./page-href";
import { useSlots } from "./slot-context";
import type { SlotOn } from "./slot-actions";

const TONES: Record<BadgeTone, BadgeProps["variant"]> = {
  neutral: "muted",
  success: "success",
  warning: "warning",
  error: "destructive",
};

const URGENCY: BadgeTone[] = ["error", "warning", "success", "neutral"];
const pressing = ({ badge }: ExtensionSlot) =>
  URGENCY.indexOf(badge?.tone ?? "neutral");

/** A slot's word, in its tone. */
export function SlotBadge({ badge }: { badge: ExtensionSlot["badge"] }) {
  if (!badge) return null;
  return (
    <Badge variant={TONES[badge.tone]} className="min-w-0">
      <span className="truncate">{badge.label}</span>
    </Badge>
  );
}

function Chip({
  slot,
  on,
  className,
}: {
  slot: ExtensionSlot;
  on: SlotOn;
  className?: string;
}) {
  const inside = (
    <>
      <ExtensionIcon url={slot.iconUrl} className="size-3 shrink-0" />
      {slot.badge!.label}
    </>
  );
  return (
    <SimpleTooltip content={slot.title}>
      <Badge
        variant={TONES[slot.badge!.tone]}
        className={cn("shrink-0 gap-1 whitespace-nowrap", className)}
        asChild={!!slot.page}
      >
        {slot.page ? (
          <Link href={pageHref(slot.page, on)}>{inside}</Link>
        ) : (
          inside
        )}
      </Badge>
    </SimpleTooltip>
  );
}

/** The badges on one resource, the most pressing first: `max` of them, one on a phone, the rest behind +N. */
export function SlotChips({
  slot,
  id,
  on = {},
  max = 1,
  className,
}: {
  slot: SlotName;
  id: string;
  on?: SlotOn;
  max?: number;
  className?: string;
}) {
  const chips = useSlots(slot, id)
    .filter((s) => s.badge)
    .toSorted((a, b) => pressing(a) - pressing(b));
  if (chips.length === 0) return null;
  return (
    <span
      data-no-row-nav
      className={cn(
        "pointer-events-auto relative z-[1] inline-flex shrink-0 items-center gap-1.5",
        className,
      )}
    >
      {chips.slice(0, max).map((s, i) => (
        <Chip
          key={s.installationId}
          slot={s}
          on={on}
          className={i > 0 ? "max-md:hidden" : undefined}
        />
      ))}
      {max > 1 && (
        <More chips={chips} on={on} shown={1} className="md:hidden" />
      )}
      <More
        chips={chips}
        on={on}
        shown={max}
        className={max > 1 ? "max-md:hidden" : undefined}
      />
    </span>
  );
}

function More({
  chips,
  on,
  shown,
  className,
}: {
  chips: ExtensionSlot[];
  on: SlotOn;
  shown: number;
  className?: string;
}) {
  const t = useTranslations("app.extensions");
  const more = chips.length - shown;
  if (more <= 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Badge
          asChild
          variant="muted"
          className={cn("tabular-nums", className)}
        >
          <button
            type="button"
            aria-label={t("more", { count: more })}
            className="cursor-pointer"
          >
            +{more}
          </button>
        </Badge>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-72 w-64 space-y-2 overflow-y-auto p-3"
      >
        {chips.map((s) => (
          <div
            key={s.installationId}
            className="flex items-center justify-between gap-3 text-sm"
          >
            <span className="truncate">{s.title}</span>
            <Chip slot={s} on={on} />
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

const TEXT: Record<BadgeTone, string> = {
  neutral: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning",
  error: "text-destructive",
};
export const toneText = (tone: BadgeTone) => TEXT[tone];

/** One line each under a card, `max` of them; the others are named on the last. */
export function SlotLines({
  slot,
  id,
  max,
}: {
  slot: SlotName;
  id: string;
  max: number;
}) {
  const t = useTranslations("app.extensions");
  const lines = useSlots(slot, id).filter((s) => s.badge);
  const hidden = lines.slice(max);
  return lines.slice(0, max).map((s, i) => (
    <p
      key={s.installationId}
      title={s.title}
      className="flex items-center gap-1.5 text-xs text-muted-foreground"
    >
      <ExtensionIcon url={s.iconUrl} className="size-3 shrink-0" />
      <span className={cn("min-w-0 truncate", toneText(s.badge!.tone))}>
        {s.badge!.label}
      </span>
      {i === max - 1 && hidden.length > 0 && (
        <span
          className="ms-auto shrink-0"
          title={hidden.map((h) => `${h.title}: ${h.badge!.label}`).join("\n")}
          aria-label={t("more", { count: hidden.length })}
        >
          +{hidden.length}
        </span>
      )}
    </p>
  ));
}
