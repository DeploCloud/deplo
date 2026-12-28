"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Bell, ChevronLeft, Plus, Send, Trash2 } from "lucide-react";

import { AlertPicker } from "@/components/settings/alert-picker";
import { ChannelMark } from "@/components/settings/channel-brand";
import {
  ChannelConfig,
  channelInput,
  channelTarget,
  isChannelReady,
  type Draft,
  type Secrets,
} from "@/components/settings/channel-config";
import { useSlotActions } from "@/components/extensions/slot-actions";
import { useSlots } from "@/components/extensions/slot-context";
import { ExtensionIcon } from "@/components/layout/extension-pages";
import { PageHeader } from "@/components/shared/page-header";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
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
import { Switch } from "@/components/ui/switch";
import { gqlAction } from "@/lib/graphql-client";
import { DEFAULT_ALERTS } from "@/lib/alerts";
import { PushRow } from "@/components/layout/mobile-phone-section";
import { pushStoreKey, useRegisterPush } from "./register-push";
import { ALL_CHANNELS } from "@/lib/types/notification";
import { cn } from "@/lib/utils";
import type {
  NotificationChannel,
  NotificationChannelInstance,
} from "@/lib/types/notification";
import type { TeamIdentity } from "@/lib/types/team";
import { NotificationIllustration } from "@/components/settings/notification-illustration";
import { NoChannelsArt } from "@/components/art/settings";

const FEATURED: NotificationChannel[] = ["discord", "email", "webhook"];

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
  const extensions = useSlots("notifications.add");
  const router = useRouter();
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

  const unused = ALL_CHANNELS.filter(
    (kind) => !channels.some((c) => c.kind === kind),
  );
  const firstPush = channels.find((c) => c.kind === "push")?.id;
  const onCount = channels.filter((c) => c.enabled).length;
  const dirty = JSON.stringify({ draft, secrets }) !== snapshot;

  function openChannel(instance: NotificationChannelInstance) {
    const { id, ...rest } = instance;
    setEditingId(id);
    setDraft(rest);
    setSecrets({});
    setSnapshot(JSON.stringify({ draft: rest, secrets: {} }));
    setOpen(true);
  }

  function openAdd(kind?: NotificationChannel) {
    setEditingId(null);
    setDraft(null);
    if (kind) pickKind(kind);
    setSecrets({});
    setSnapshot(JSON.stringify({ draft: null, secrets: {} }));
    setOpen(true);
  }

  function pickKind(kind: NotificationChannel) {
    setDraft({
      kind,
      name: "",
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

  async function test() {
    if (!editingId) return;
    setTesting(true);
    try {
      const res = await gqlAction(
        `mutation($id: ID!) { testNotificationChannel(id: $id) }`,
        { id: editingId },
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
    <div className="space-y-6" aria-busy={loading || undefined}>
      <PageHeader
        docs="notifications.overview"
        title={t("title")}
        description={t("description")}
        actions={
          canManage && (
            <Button size="sm" onClick={() => openAdd()}>
              <Plus className="size-4" />
              {t("addChannel")}
            </Button>
          )
        }
      />

      <div
        className={cn(
          "grid items-start gap-6",
          channels.length > 0 && "xl:grid-cols-[minmax(0,1fr)_27rem] xl:gap-12",
        )}
      >
        <div className="min-w-0 space-y-4">
          {channels.length === 0 ? (
            <Bone box loading={loading} className="w-full rounded-xl">
              <EmptyState
                graphic={<NoChannelsArt />}
                className={loading ? "w-full py-12" : "py-12"}
                title={t("emptyTitle")}
                docs="notifications.channels"
                description={t("emptyDescription")}
              />
            </Bone>
          ) : (
            <div className="space-y-3">
              <div className="flex w-fit flex-wrap items-center gap-1.5 px-1 text-sm font-medium">
                <Bell className="size-4" />
                {t("alertChannels")}
                <InfoTip
                  content={t("alertChannelsInfo")}
                  docs="notifications.channels"
                />
                <Badge
                  variant={onCount === 0 ? "muted" : "secondary"}
                  className="tabular-nums"
                >
                  {t("onCount", { count: onCount })}
                </Badge>
              </div>
              <div className="grid items-start gap-3 sm:grid-cols-2">
                {channels.map((instance) => (
                  <div key={instance.id} className="min-w-0 space-y-3">
                    <ChannelRow
                      instance={instance}
                      canManage={canManage}
                      onOpen={() => openChannel(instance)}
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
              </div>
              {canManage && unused.length + extensions.length > 0 && (
                <div className="space-y-3 pt-4">
                  <h2 className="px-1 text-sm font-medium">
                    {t("moreChannels")}
                  </h2>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {unused.map((kind) => (
                      <KindTile key={kind} kind={kind} onPick={openAdd} />
                    ))}
                    <ExtensionTiles />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {channels.length > 0 && (
          <aside className="hidden xl:sticky xl:top-20 xl:block">
            <NotificationIllustration className="h-auto w-full" />
          </aside>
        )}
      </div>

      <Dialog open={open} onOpenChange={(next) => !next && setOpen(false)}>
        <DialogContent
          selfManaged
          className="h-[46rem] max-h-[85vh] max-w-2xl grid-rows-[minmax(0,1fr)] gap-0 p-0"
        >
          <form
            className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft && canManage && (dirty || !editingId)) save();
              else setOpen(false);
            }}
          >
            <div className="flex items-start gap-3 border-b border-border p-4 pr-12">
              {draft ? (
                <>
                  <ChannelMark channel={draft.kind} />
                  <div className="min-w-0 flex-1">
                    <DialogTitle className="flex items-center gap-1.5">
                      {draft.name || t(`kind.${draft.kind}`)}
                    </DialogTitle>
                    <DialogDescription className="mt-1">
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
              ) : (
                <div className="min-w-0 flex-1">
                  <DialogTitle>{t("addTitle")}</DialogTitle>
                  <DialogDescription className="mt-1">
                    {t("addDescription")}
                  </DialogDescription>
                </div>
              )}
            </div>

            <div className="min-h-0 space-y-5 overflow-y-auto p-4">
              {!draft ? (
                <div className="space-y-4">
                  <div className="grid gap-2 sm:grid-cols-3">
                    {FEATURED.map((kind) => (
                      <KindTile
                        key={kind}
                        kind={kind}
                        featured
                        onPick={pickKind}
                      />
                    ))}
                  </div>
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-muted-foreground">
                      {t("moreChannels")}
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {ALL_CHANNELS.filter((k) => !FEATURED.includes(k)).map(
                        (kind) => (
                          <KindTile key={kind} kind={kind} onPick={pickKind} />
                        ),
                      )}
                      <ExtensionTiles onPick={() => setOpen(false)} />
                    </div>
                  </div>
                </div>
              ) : (
                <>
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
                {draft && !editingId && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDraft(null);
                      setSecrets({});
                    }}
                  >
                    <ChevronLeft className="size-3.5" />
                    {tc("back")}
                  </Button>
                )}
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
                      onClick={() => void test()}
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

/** The channels extensions add: each opens what its extension says, Deplo keeps nothing of them. */
function ExtensionTiles({ onPick }: { onPick?: () => void }) {
  const { act, running } = useSlotActions();
  return useSlots("notifications.add").flatMap((slot) =>
    slot.actions.map((action) => (
      <button
        key={slot.installationId}
        type="button"
        disabled={running !== null}
        onClick={() => {
          onPick?.();
          act(slot, action);
        }}
        className={`flex items-center gap-3 border-border ${TILE}`}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
          <ExtensionIcon url={slot.iconUrl} className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">
            {slot.title}
          </span>
          <span className="mt-1 block text-xs text-muted-foreground">
            {action.label}
          </span>
        </span>
      </button>
    )),
  );
}

const TILE =
  "rounded-xl border p-3 text-left transition-colors hover:border-ring hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function KindTile({
  kind,
  featured,
  onPick,
}: {
  kind: NotificationChannel;
  featured?: boolean;
  onPick: (kind: NotificationChannel) => void;
}) {
  const t = useTranslations("integrations.notifications");
  if (featured)
    return (
      <button
        type="button"
        onClick={() => onPick(kind)}
        className={`flex flex-col items-center gap-2 border-border ${TILE} py-4 text-center`}
      >
        <ChannelMark channel={kind} className="size-10" />
        <span className="text-sm font-medium">{t(`kind.${kind}`)}</span>
        <span className="text-xs leading-snug text-muted-foreground">
          {t(`channels.${kind}`)}
        </span>
      </button>
    );
  return (
    <button
      type="button"
      onClick={() => onPick(kind)}
      className={`flex items-center gap-3 border-border ${TILE}`}
    >
      <ChannelMark channel={kind} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium">
            {t(`kind.${kind}`)}
          </span>
        </span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {t(`channels.${kind}`)}
        </span>
      </span>
    </button>
  );
}

function DeviceRow({
  icon: Icon,
  title,
  sub,
  trail,
}: Parameters<Parameters<typeof PushRow>[0]["Row"]>[0]) {
  return (
    <Card className="flex items-center gap-3 p-3">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="mt-1 block text-xs text-muted-foreground">{sub}</span>
      </span>
      {trail}
    </Card>
  );
}

function ChannelRow({
  instance,
  canManage,
  onOpen,
  onDelete,
  onToggle,
}: {
  instance: NotificationChannelInstance;
  canManage: boolean;
  onOpen: () => void;
  onDelete: () => void;
  onToggle: (on: boolean) => void;
}) {
  const t = useTranslations("integrations.notifications");
  const ready = isChannelReady(instance, {});
  const target = channelTarget(instance);
  const noAlerts = instance.alerts.length === 0;
  const status = !instance.enabled
    ? ""
    : !ready
      ? t("needsSetup")
      : noAlerts
        ? t("noAlerts")
        : "";
  return (
    <Card className="flex items-center gap-3 p-3 transition-colors hover:border-ring hover:bg-accent">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ChannelMark channel={instance.kind} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">
              {instance.name || t(`kind.${instance.kind}`)}
            </span>
            {instance.name && (
              <Badge variant="secondary">{t(`kind.${instance.kind}`)}</Badge>
            )}
          </span>
          <span className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {target && <span className="truncate font-mono">{target}</span>}
            {target && status && <span aria-hidden>·</span>}
            {status && (
              <span
                className={
                  instance.enabled && (!ready || noAlerts)
                    ? "text-[var(--warning)]"
                    : undefined
                }
              >
                {status}
              </span>
            )}
          </span>
        </span>
      </button>
      <Switch
        checked={instance.enabled}
        disabled={!canManage}
        aria-label={t(instance.enabled ? "turnOff" : "turnOn", {
          name: instance.name || t(`kind.${instance.kind}`),
        })}
        onCheckedChange={onToggle}
      />
      {canManage && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-destructive"
          onClick={onDelete}
          aria-label={t("remove", {
            name: instance.name || t(`kind.${instance.kind}`),
          })}
        >
          <Trash2 className="size-4" />
        </Button>
      )}
    </Card>
  );
}
