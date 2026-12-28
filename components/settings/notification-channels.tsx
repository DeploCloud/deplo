"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { MoreHorizontal, Pencil, Plus, Send, Trash2 } from "lucide-react";

import { useSlotActions } from "@/components/extensions/slot-actions";
import { useSlots } from "@/components/extensions/slot-context";
import { ExtensionIcon } from "@/components/layout/extension-pages";
import type { PushRow } from "@/components/layout/mobile-phone-section";
import {
  CHANNEL_BRAND,
  ChannelMark,
} from "@/components/settings/channel-brand";
import {
  channelTarget,
  isChannelReady,
} from "@/components/settings/channel-config";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { ALERT_CATEGORIES, DEFAULT_ALERTS } from "@/lib/alerts";
import {
  ALL_ALERTS,
  ALL_CHANNELS,
  type AlertKey,
  type NotificationChannel,
  type NotificationChannelInstance,
} from "@/lib/types/notification";

/** What to add next, the easiest to set up first. */
const SUGGESTED: NotificationChannel[] = [
  "discord",
  "email",
  "push",
  "slack",
  "telegram",
  "msteams",
  "webhook",
];

/** Three kinds not added yet, one fewer for each channel past the first, none from four on. */
export function suggestedKinds(
  channels: Pick<NotificationChannelInstance, "kind">[],
): NotificationChannel[] {
  const room = Math.max(0, Math.min(3, 4 - channels.length));
  return SUGGESTED.filter((k) => !channels.some((c) => c.kind === k)).slice(
    0,
    room,
  );
}

/** The name a second channel of one kind starts with ("Discord 2"); the first needs none. */
export function nextChannelName(
  channels: Pick<NotificationChannelInstance, "kind" | "name">[],
  kind: NotificationChannel,
  label: string,
): string {
  let n = channels.filter((c) => c.kind === kind).length + 1;
  if (n === 1) return "";
  while (channels.some((c) => c.name === `${label} ${n}`)) n++;
  return `${label} ${n}`;
}

export function AddChannelMenu({
  buttonRef,
  onPick,
}: {
  buttonRef: React.Ref<HTMLButtonElement>;
  onPick: (kind: NotificationChannel) => void;
}) {
  const t = useTranslations("integrations.notifications");
  const { act, running } = useSlotActions();
  // The channels extensions add: each opens what its extension says, Deplo keeps nothing of them.
  const extensions = useSlots("notifications.add");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={buttonRef} size="sm">
          <Plus className="size-4" />
          {t("addChannel")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {ALL_CHANNELS.map((kind) => (
          <DropdownMenuItem key={kind} onSelect={() => onPick(kind)}>
            <ChannelMark channel={kind} className="size-7 rounded-md" />
            {t(`kind.${kind}`)}
          </DropdownMenuItem>
        ))}
        {extensions.flatMap((slot) =>
          slot.actions.map((action) => (
            <DropdownMenuItem
              key={`${slot.installationId}:${action.label}`}
              disabled={running !== null}
              onSelect={() => act(slot, action)}
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground">
                <ExtensionIcon url={slot.iconUrl} className="size-4" />
              </span>
              <span className="truncate">{slot.title}</span>
            </DropdownMenuItem>
          )),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SuggestedChannels({
  kinds,
  onPick,
}: {
  kinds: NotificationChannel[];
  onPick: (kind: NotificationChannel) => void;
}) {
  const t = useTranslations("integrations.notifications");
  return (
    <section className="space-y-2.5">
      <h2 className="px-1 text-xs font-medium text-muted-foreground">
        {t("suggested")}
      </h2>
      <div className="space-y-2">
        {kinds.map((kind) => {
          const Icon = CHANNEL_BRAND[kind].icon;
          return (
            <button
              key={kind}
              type="button"
              onClick={() => onPick(kind)}
              aria-label={t("add", { name: t(`kind.${kind}`) })}
              className="flex w-full items-center gap-3 rounded-xl border border-dashed border-border px-4 py-3 text-start text-sm font-medium text-muted-foreground transition-colors hover:border-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-dashed border-border">
                {Icon && <Icon className="size-4.5" />}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {t(`kind.${kind}`)}
              </span>
              <Plus className="me-2 size-4 max-md:me-3.5" />
            </button>
          );
        })}
      </div>
    </section>
  );
}

function useAlertSummary() {
  const t = useTranslations("integrations.notifications");
  const ta = useTranslations("integrations.alerts.categories");
  return (alerts: AlertKey[]) => {
    const on = new Set(alerts);
    if (on.size === 0) return t("noAlerts");
    if (on.size === ALL_ALERTS.length) return t("allAlerts");
    if (
      on.size === DEFAULT_ALERTS.length &&
      DEFAULT_ALERTS.every((a) => on.has(a))
    )
      return t("defaultAlerts");
    return ALERT_CATEGORIES.filter((c) => c.alerts.some((a) => on.has(a)))
      .map((c) => ta(`${c.key}.label`))
      .join(", ");
  };
}

export function ChannelRow({
  instance,
  canManage,
  testing,
  onOpen,
  onTest,
  onDelete,
  onToggle,
}: {
  instance: NotificationChannelInstance;
  canManage: boolean;
  testing: boolean;
  onOpen: () => void;
  onTest: () => void;
  onDelete: () => void;
  onToggle: (on: boolean) => void;
}) {
  const t = useTranslations("integrations.notifications");
  const tc = useTranslations("common");
  const ts = useTranslations("shared");
  const summary = useAlertSummary();
  const ready = isChannelReady(instance, {});
  const name = instance.name || t(`kind.${instance.kind}`);
  const target =
    instance.kind === "push" ? t("pushTarget") : channelTarget(instance);
  return (
    <div className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-accent">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-start focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ChannelMark channel={instance.kind} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="truncate text-sm font-medium">{name}</span>
            {target && (
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {target}
              </span>
            )}
          </span>
          <span
            className={
              instance.enabled && (!ready || instance.alerts.length === 0)
                ? "mt-0.5 block truncate text-xs text-[var(--warning)]"
                : "mt-0.5 block truncate text-xs text-muted-foreground"
            }
          >
            {instance.enabled && !ready
              ? t("needsSetup")
              : summary(instance.alerts)}
          </span>
        </span>
      </button>
      <Switch
        checked={instance.enabled}
        disabled={!canManage}
        aria-label={t(instance.enabled ? "turnOff" : "turnOn", { name })}
        onCheckedChange={onToggle}
      />
      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
              aria-label={ts("actionsFor", { name })}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onSelect={onOpen}>
              <Pencil className="size-4" />
              {t("edit")}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!instance.enabled || !ready || testing}
              onSelect={onTest}
            >
              <Send className="size-4" />
              {t("sendTest")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <Trash2 className="size-4" />
              {tc("remove")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** This one device, under the push channel it belongs to. */
export function DeviceRow({
  title,
  sub,
  note,
  trail,
}: Parameters<Parameters<typeof PushRow>[0]["Row"]>[0]) {
  return (
    <div className="flex items-center gap-3 ps-16 pe-4 pb-3.5">
      <span className="min-w-0 flex-1 text-sm text-muted-foreground">
        {title}
        {note && <span className="mt-0.5 block text-xs">{sub}</span>}
      </span>
      {trail}
      <span className="size-8 max-md:size-11" />
    </div>
  );
}
