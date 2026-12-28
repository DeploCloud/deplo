"use client";

import * as React from "react";
import {
  useFormatter,
  useTranslations,
  type createTranslator,
} from "next-intl";
import { toast } from "sonner";
import { Clock, MoreHorizontal, PauseCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Bone } from "@/components/ui/skeleton";
import { TimezonePicker } from "@/components/servers/timezone-picker";
import { gqlAction } from "@/lib/graphql-client";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { ToggleRow } from "@/components/settings/deplo-settings-panel/general-parts";
import { daysAndClock, slotHours } from "@/lib/auto-updates/window";
import type { AutoUpdateStatus } from "@/lib/data/auto-updates";
import type { Messages } from "@/lib/i18n/catalog";
import type { Formatter } from "@/lib/i18n/format";

export type { AutoUpdateStatus };

const SET = /* GraphQL */ `
  mutation SetAutoUpdates(
    $enabled: Boolean
    $prerelease: Boolean
    $hour: Int
    $timezone: String
  ) {
    setAutoUpdates(
      enabled: $enabled
      prerelease: $prerelease
      hour: $hour
      timezone: $timezone
    ) {
      current
    }
  }
`;

const pad = (n: number) => `${String(n).padStart(2, "0")}:00`;

type AutoUpdateWords = ReturnType<
  typeof createTranslator<Messages, "platform.autoUpdate">
>;

function when(
  t: AutoUpdateWords,
  format: Formatter,
  iso: string,
  tz: string,
  now: Date,
): string {
  const at = new Date(iso);
  const { days, time } = daysAndClock(at, now, tz);
  if (days <= 0) return t("at.today", { time });
  if (days === 1) return t("at.tomorrow", { time });
  const day = format.dateTime(at, {
    timeZone: tz,
    day: "numeric",
    month: "short",
  });
  return t("at.on", { day, time });
}

export function autoUpdateLine(
  t: AutoUpdateWords,
  format: Formatter,
  s: AutoUpdateStatus,
  next: string | null,
  now: Date,
): string {
  const product = "Deplo";
  const timezone = s.timezone;
  if (s.blockedBy === "provider") return t("line.provider", { product });
  if (s.blockedBy === "canary") return t("line.canary");
  if (s.blockedBy === "host") return t("line.host", { product });
  if (!s.enabled) return t("line.off");
  if (next && s.heldReason) return t("line.byHand", { version: next });
  if (s.prerelease) return t("line.prerelease");
  if (next && s.installsAt) {
    const line = t("line.installs", {
      version: next,
      when: when(t, format, s.installsAt, timezone, now),
      timezone,
    });
    if (!s.postponedBy) return line;
    return `${line} ${t("line.postponed", { times: s.postponedTimes, name: s.postponedBy })}`;
  }
  if (s.nextCheckAt)
    return t("line.nextCheck", {
      when: when(t, format, s.nextCheckAt, timezone, now),
      timezone,
    });
  return t("line.on");
}

/** Turning them on where canaries and commits install themselves asks to take the risk first. */
export const asksRisk = (
  s: Pick<AutoUpdateStatus, "enabled" | "blockedBy" | "prerelease">,
) => s.blockedBy === "canary" || (s.prerelease && !s.enabled);

/** Shown while the schedule is read, or with why it could not be. */
export function AutoUpdateRowPending({
  error,
  checked,
}: {
  error: string | null;
  /** Shows the switch as last seen, off limits, instead of a placeholder. */
  checked?: boolean;
}) {
  const t = useTranslations("platform.autoUpdate");
  const off = (
    <Switch checked={checked ?? false} disabled aria-label={t("title")} />
  );
  return (
    <ToggleRow
      title={t("title")}
      note={error}
      control={error || checked !== undefined ? off : <Bone box>{off}</Bone>}
    />
  );
}

export function AutoUpdateRow({
  status,
  next,
  onChanged,
}: {
  status: AutoUpdateStatus;
  next: string | null;
  onChanged: () => Promise<void> | void;
}) {
  const t = useTranslations("platform.autoUpdate");
  const format = useFormatter();
  const [pending, startTransition] = React.useTransition();
  const [editing, setEditing] = React.useState(false);
  const adopted = React.useRef(false);
  const blocked = status.blockedBy !== null;
  const [forcing, setForcing] = React.useState(false);

  // The machine only says UTC: the admin's own browser knows better.
  React.useEffect(() => {
    if (status.timezoneSource !== "default" || adopted.current) return;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz || /^(etc\/)?(utc|gmt)/i.test(tz)) return;
    adopted.current = true;
    void gqlAction(
      /* GraphQL */ `
        mutation AdoptAutoUpdateTimezone($timezone: String!) {
          adoptAutoUpdateTimezone(timezone: $timezone) {
            current
          }
        }
      `,
      { timezone: tz },
    ).then((res) => {
      if (res.ok) void onChanged();
    });
  }, [status.timezoneSource, onChanged]);

  const draft = useSavedDraft(status.enabled, {
    anchor: "auto-updates-row",
    save: async (on) => {
      const res = await gqlAction(SET, { enabled: on });
      if (res.ok) await onChanged();
      return res;
    },
  });

  function postpone() {
    startTransition(async () => {
      const res = await gqlAction(/* GraphQL */ `
        mutation PostponeAutoUpdate {
          postponeAutoUpdate {
            current
          }
        }
      `);
      if (!res.ok) return void toast.error(res.error);
      toast.success(t("postponedToast"));
      await onChanged();
    });
  }

  const canPostpone = Boolean(
    next && status.installsAt && status.enabled && !blocked,
  );

  const line = autoUpdateLine(t, format, status, next, new Date());
  const needsALook =
    status.blockedBy === "provider" ||
    status.blockedBy === "host" ||
    Boolean(status.enabled && next && status.heldReason);

  return (
    <ToggleRow
      id="auto-updates-row"
      changed={draft.dirty}
      title={t("title")}
      htmlFor="auto-updates"
      docs="upgrade.automatic"
      info={
        <>
          {line} {t("info")}
        </>
      }
      note={needsALook ? line : null}
      control={
        <>
          {!blocked && status.enabled && !status.prerelease && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground hover:text-foreground"
                  aria-label={t("options")}
                  disabled={pending}
                >
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {canPostpone && (
                  <DropdownMenuItem onSelect={postpone}>
                    <PauseCircle className="size-4" />
                    {t("postpone")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setEditing(true)}>
                  <Clock className="size-4" />
                  {t("changeSchedule")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Switch
            id="auto-updates"
            checked={draft.value && !blocked}
            disabled={(blocked && status.blockedBy !== "canary") || pending}
            onCheckedChange={(on) =>
              on && asksRisk(status) ? setForcing(true) : draft.set(on)
            }
          />
        </>
      }
    >
      <ScheduleDialog
        open={editing}
        onOpenChange={setEditing}
        status={status}
        onSaved={onChanged}
      />
      <ConfirmAction
        open={forcing}
        onOpenChange={setForcing}
        title={t("force.title")}
        description={t.rich("force.body", {
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={t("force.consequence")}
        confirmLabel={t("force.confirm")}
        successMessage={t("force.done")}
        onConfirm={async () => {
          const res = await gqlAction(SET, { enabled: true, prerelease: true });
          if (res.ok) await onChanged();
          return res;
        }}
      />
    </ToggleRow>
  );
}

function ScheduleDialog({
  open,
  onOpenChange,
  status,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: AutoUpdateStatus;
  onSaved: () => Promise<void> | void;
}) {
  const t = useTranslations("platform.autoUpdate.schedule");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title", { product: "Deplo" })}</DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              product: "Deplo",
              strong: (c) => <strong>{c}</strong>,
            })}
          </DialogDescription>
        </DialogHeader>
        <ScheduleForm
          status={status}
          onClose={() => onOpenChange(false)}
          onSaved={onSaved}
        />
      </DialogContent>
    </Dialog>
  );
}

// Mounted with each opening, so it starts from the schedule in force and today's clock.
function ScheduleForm({
  status,
  onClose,
  onSaved,
}: {
  status: AutoUpdateStatus;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const t = useTranslations("platform.autoUpdate.schedule");
  const tc = useTranslations("common");
  const [hour, setHour] = React.useState(status.hour);
  const [timezone, setTimezone] = React.useState(status.timezone);
  const [now] = React.useState(() => Date.now());
  const [saving, startSaving] = React.useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    startSaving(async () => {
      const res = await gqlAction(SET, {
        hour,
        ...(timezone !== status.timezone ? { timezone } : {}),
      });
      if (!res.ok) return void toast.error(res.error);
      toast.success(t("moved"));
      onClose();
      await onSaved();
    });
  }

  const [first, , last] = slotHours(hour);
  return (
    <form className="grid gap-4" onSubmit={save}>
      <div className="space-y-4">
        <div className="space-y-2">
          <FieldLabel
            htmlFor="auto-update-hour"
            info={t("hourInfo", {
              first: pad(first),
              second: pad((first + 1) % 24),
              last: pad(last),
            })}
          >
            {t("hour")}
          </FieldLabel>
          <Select
            value={String(hour)}
            onValueChange={(v) => setHour(Number(v))}
          >
            <SelectTrigger id="auto-update-hour">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: 24 }, (_, h) => (
                <SelectItem key={h} value={String(h)}>
                  {pad(h)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <FieldLabel
            htmlFor="auto-update-timezone"
            info={t("timezoneInfo", { product: "Deplo" })}
          >
            {t("timezone")}
          </FieldLabel>
          <TimezonePicker
            id="auto-update-timezone"
            value={timezone}
            onChange={setTimezone}
            now={now}
          />
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {tc("cancel")}
        </Button>
        <Button type="submit" disabled={saving}>
          {tc("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
