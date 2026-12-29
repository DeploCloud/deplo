"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Send } from "lucide-react";

import { AlertPicker } from "@/components/settings/alert-picker";
import { ChannelMark } from "@/components/settings/channel-brand";
import {
  ChannelConfig,
  channelInput,
  isChannelReady,
  type Draft,
  type Secrets,
} from "@/components/settings/channel-config";
import {
  AddChannelMenu,
  ChannelRow,
  DeviceRow,
  nextChannelName,
  SuggestedChannels,
  suggestedKinds,
} from "@/components/settings/notification-channels";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { PageHeader } from "@/components/shared/page-header";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { gqlAction } from "@/lib/graphql-client";
import { DEFAULT_ALERTS } from "@/lib/alerts";
import { PushRow } from "@/components/layout/mobile-phone-section";
import { pushStoreKey, useRegisterPush } from "./register-push";
import { cn } from "@/lib/utils";
import type {
  NotificationChannel,
  NotificationChannelInstance,
} from "@/lib/types/notification";
import type { TeamIdentity } from "@/lib/types/team";
import { NotificationIllustration } from "@/components/settings/notification-illustration";

/** Set up with a single address, which fits beside the name. */
const ONE_FIELD: NotificationChannel[] = [
  "discord",
  "slack",
  "msteams",
  "webhook",
];

export function NotificationsPanel({
  initial,
  vapidPublicKey,
  canManage,
  team,
  loading = false,
}: {
  initial: NotificationChannelInstance[];
  vapidPublicKey: string;
  canManage: boolean;
  team?: TeamIdentity;
  loading?: boolean;
}) {
  const t = useTranslations("integrations.notifications");
  const tc = useTranslations("common");
  const registerPush = useRegisterPush();
  const router = useRouter();
  const addButton = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [secrets, setSecrets] = React.useState<Secrets>({});
  const [snapshot, setSnapshot] = React.useState<string>("");
  const [saving, startSave] = React.useTransition();
  const [testing, setTesting] = React.useState(false);
  const [deleting, setDeleting] =
    React.useState<NotificationChannelInstance | null>(null);
  const { visible, remove, restore } = useOptimisticRemove(
    initial,
    (c) => c.id,
  );
  const [pendingEnabled, setPendingEnabled] = React.useState<
    Record<string, boolean>
  >({});
  const stale = Object.keys(pendingEnabled).filter((id) => {
    const served = initial.find((c) => c.id === id);
    return !served || served.enabled === pendingEnabled[id];
  });
  if (stale.length > 0)
    setPendingEnabled((p) =>
      Object.fromEntries(
        Object.entries(p).filter(([id]) => !stale.includes(id)),
      ),
    );
  const channels = visible.map((c) =>
    c.id in pendingEnabled ? { ...c, enabled: pendingEnabled[c.id] } : c,
  );

  const suggested = suggestedKinds(channels);
  const firstPush = channels.find((c) => c.kind === "push")?.id;
  const dirty = JSON.stringify({ draft, secrets }) !== snapshot;

  function openChannel(instance: NotificationChannelInstance) {
    const { id, ...rest } = instance;
    setEditingId(id);
    setDraft(rest);
    setSecrets({});
    setSnapshot(JSON.stringify({ draft: rest, secrets: {} }));
    setOpen(true);
  }

  function openAdd(kind: NotificationChannel) {
    setEditingId(null);
    setSecrets({});
    setSnapshot("");
    setDraft({
      kind,
      name: nextChannelName(channels, kind, t(`kind.${kind}`)),
      enabled: kind !== "push",
      url: "",
      target: "",
      emailFrom: "",
      emailProvider: "resend",
      smtpHost: "",
      smtpPort: 587,
      smtpUser: "",
      secretSet: false,
      secret2Set: false,
      alerts: [...DEFAULT_ALERTS],
    });
    setOpen(true);
  }

  function patchDraft(value: Partial<Draft>) {
    setDraft((d) => (d ? { ...d, ...value } : d));
  }

  function save() {
    if (!draft) return;
    setOpen(false);
    startSave(async () => {
      const res = await gqlAction(
        `mutation($id: ID, $input: NotificationChannelInput!) { saveNotificationChannel(id: $id, input: $input) { id } }`,
        { id: editingId, input: channelInput(draft, secrets) },
      );
      if (res.ok) toast.success(editingId ? t("saved") : t("added"));
      else {
        setOpen(true);
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  async function test(id: string) {
    setTesting(true);
    try {
      const res = await gqlAction(
        `mutation($id: ID!) { testNotificationChannel(id: $id) }`,
        { id },
      );
      if (res.ok) toast.success(t("testSent"));
      else toast.error(res.error);
    } finally {
      setTesting(false);
    }
  }

  async function subscribeHere(): Promise<boolean> {
    const endpoint = await registerPush(vapidPublicKey);
    if (endpoint && team) localStorage.setItem(pushStoreKey(team.id), endpoint);
    return endpoint !== null;
  }

  async function toggle(on: boolean) {
    if (!draft) return;
    if (draft.kind === "push" && on && !(await subscribeHere())) return;
    patchDraft({ enabled: on });
  }

  async function setEnabled(
    instance: NotificationChannelInstance,
    on: boolean,
  ) {
    if (instance.kind === "push" && on && !(await subscribeHere())) return;
    setPendingEnabled((p) => ({ ...p, [instance.id]: on }));
    const res = await gqlAction(
      `mutation($id: ID, $input: NotificationChannelInput!) { saveNotificationChannel(id: $id, input: $input) { id } }`,
      {
        id: instance.id,
        input: channelInput({ ...instance, enabled: on }, {}),
      },
    );
    if (!res.ok) {
      setPendingEnabled((p) => {
        const next = { ...p };
        delete next[instance.id];
        return next;
      });
      toast.error(res.error);
      return;
    }
    router.refresh();
  }

  const ready = draft ? isChannelReady(draft, secrets) : false;

  return (
    <div aria-busy={loading || undefined}>
      <div className="grid items-start gap-10 xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <PageHeader
            docs="notifications.overview"
            title={t("title")}
            description={t("description")}
            actions={
              canManage && (
                <AddChannelMenu buttonRef={addButton} onPick={openAdd} />
              )
            }
          />
          {loading ? (
            <Skeleton className="h-60 rounded-xl" />
          ) : (
            <AnimatedHeight scroll={false} className="space-y-6">
              {channels.length > 0 && (
                <Card className="divide-y divide-border overflow-hidden">
                  {channels.map((instance) => (
                    <div key={instance.id}>
                      <ChannelRow
                        instance={instance}
                        canManage={canManage}
                        testing={testing}
                        onOpen={() => openChannel(instance)}
                        onTest={() => void test(instance.id)}
                        onDelete={() => setDeleting(instance)}
                        onToggle={(on) => void setEnabled(instance, on)}
                      />
                      {team && instance.id === firstPush && (
                        <PushRow
                          key={String(instance.enabled)}
                          team={team}
                          canManageAlerts={canManage}
                          Row={DeviceRow}
                        />
                      )}
                    </div>
                  ))}
                </Card>
              )}
              {canManage && suggested.length > 0 && (
                <SuggestedChannels kinds={suggested} onPick={openAdd} />
              )}
            </AnimatedHeight>
          )}
        </div>
        <aside className="hidden xl:sticky xl:top-20 xl:block">
          <NotificationIllustration
            channels={channels}
            className="h-auto w-full"
          />
        </aside>
      </div>

      <Dialog open={open} onOpenChange={(next) => !next && setOpen(false)}>
        <DialogContent
          selfManaged
          onCloseAutoFocus={(event) => {
            // The menu item that opened it is gone by now.
            if (editingId) return;
            event.preventDefault();
            addButton.current?.focus();
          }}
          className="max-h-[85vh] max-w-xl grid-rows-[minmax(0,1fr)] gap-0 p-0"
        >
          <form
            className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft && canManage && (dirty || !editingId)) save();
              else setOpen(false);
            }}
          >
            <div className="flex items-center gap-3 p-4 pe-12">
              {draft && (
                <>
                  <ChannelMark channel={draft.kind} />
                  <div className="min-w-0 flex-1">
                    <DialogTitle className="flex items-center gap-1.5">
                      <span className="truncate">
                        {draft.name || t(`kind.${draft.kind}`)}
                      </span>
                      <InfoTip
                        content={t(`channels.${draft.kind}`)}
                        docs="notifications.channels"
                      />
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                      {t(`channels.${draft.kind}`)}
                    </DialogDescription>
                  </div>
                  <Switch
                    checked={draft.enabled}
                    disabled={!canManage}
                    aria-label={t("turnOn", { name: t(`kind.${draft.kind}`) })}
                    onCheckedChange={(on) => void toggle(on)}
                  />
                </>
              )}
            </div>

            <div className="min-h-0 space-y-5 overflow-y-auto px-4 pt-1 pb-4">
              {draft && (
                <>
                  <div
                    className={cn(
                      "grid gap-3",
                      ONE_FIELD.includes(draft.kind) &&
                        "sm:grid-cols-[2fr_3fr]",
                    )}
                  >
                    <div className="space-y-1">
                      <Label
                        htmlFor="channel-name"
                        className="text-xs text-muted-foreground"
                      >
                        {t("name")}
                      </Label>
                      <Input
                        id="channel-name"
                        value={draft.name}
                        disabled={!canManage}
                        onChange={(e) => patchDraft({ name: e.target.value })}
                        placeholder={t(`kind.${draft.kind}`)}
                      />
                    </div>
                    <ChannelConfig
                      draft={draft}
                      secrets={secrets}
                      onPatch={patchDraft}
                      onSecret={(key, value) =>
                        setSecrets((s) => ({ ...s, [key]: value }))
                      }
                      readOnly={!canManage}
                    />
                  </div>
                  <AlertPicker
                    alerts={draft.alerts}
                    disabled={!canManage}
                    onChange={(alerts) => patchDraft({ alerts })}
                  />
                </>
              )}
            </div>

            <DialogFooter className="items-center gap-1.5 border-t border-border p-4">
              <div className="flex flex-wrap items-center gap-1.5">
                {editingId && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        !canManage ||
                        !draft?.enabled ||
                        !ready ||
                        dirty ||
                        testing
                      }
                      onClick={() => void test(editingId)}
                    >
                      <Send className="size-3.5" />
                      {testing ? t("sending") : t("sendTest")}
                    </Button>
                    {dirty && (
                      <span className="text-xs text-muted-foreground">
                        {t("saveToTest")}
                      </span>
                    )}
                  </>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setOpen(false)}
                >
                  {dirty ? tc("cancel") : tc("close")}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    saving || !canManage || !draft || (!!editingId && !dirty)
                  }
                >
                  {saving
                    ? t("saving")
                    : editingId
                      ? tc("save")
                      : t("addChannel")}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmAction
        open={deleting !== null}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={t("removeTitle")}
        description={t("removeDescription", {
          name: deleting
            ? deleting.name || t(`kind.${deleting.kind}`)
            : t("thisChannel"),
        })}
        confirmLabel={tc("remove")}
        successMessage={t("removed")}
        optimistic
        onConfirm={async () => {
          const id = deleting!.id;
          remove(id);
          const res = await gqlAction(
            `mutation($id: ID!) { deleteNotificationChannel(id: $id) }`,
            { id },
          );
          if (!res.ok) restore(id);
          router.refresh();
          return res;
        }}
      />
    </div>
  );
}
