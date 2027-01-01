"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  Box,
  Clock,
  PanelLeft,
  RefreshCw,
  Settings2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Link from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import { Fill } from "@/components/motion/fill";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { titleClass } from "@/components/shared/page-header";
import { RowActions, RowKebab } from "@/components/shared/row-actions";
import { WarningNotice } from "@/components/shared/warning-notice";
import type { InstalledExtension } from "@/lib/data/extensions/packages";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import { useRouter, useSearchParams } from "@/lib/nav";
import { describeCron } from "@/lib/schedule";
import {
  ExtensionMeta,
  ExtensionStatus,
  ExtensionTile,
} from "./extension-list";
import { ExtensionSettings } from "./extension-settings";
import {
  placeKey,
  DetailsToggle,
  PermissionRows,
  PlainRow,
} from "./plain-permissions";
import { UninstallDataChoice } from "./uninstall-choice";
import { resumeExtension, WorkerNotice } from "./worker-notice";

const TABS = ["overview", "settings", "activity"] as const;
type TabId = (typeof TABS)[number];

const hasSettings = (e: InstalledExtension) =>
  e.settings.length + e.webhooks.length > 0 || e.approvedDestinations !== null;

export function ExtensionHeader({
  extension: e,
  children,
}: {
  extension: InstalledExtension;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <ExtensionTile iconUrl={e.iconUrl} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-3">
          <h1 className={`truncate ${titleClass.page}`}>{e.name}</h1>
          <ExtensionStatus extension={e} />
        </div>
        <p className="text-xs text-balance text-muted-foreground">
          <ExtensionMeta extension={e} />
        </p>
      </div>
      {children}
    </div>
  );
}

/** The hosting Deplo's own extension updates at night; this asks for it now. */
function CheckForUpdates({ extension: e }: { extension: InstalledExtension }) {
  const t = useTranslations("platform.extensions.update");
  const router = useRouter();
  const [checking, startChecking] = React.useTransition();
  const check = () =>
    startChecking(async () => {
      const res = await gqlAction<{
        updateHostingExtension: { version: string };
      }>(
        `mutation UpdateHostingExtension { updateHostingExtension { version } }`,
      );
      if (!res.ok || !res.data) {
        if (!res.ok) toast.error(res.error);
        return;
      }
      const { version } = res.data.updateHostingExtension;
      toast.success(
        t(version === e.version ? "none" : "done", { name: e.name, version }),
      );
      router.refresh();
    });
  return (
    <RowActions
      title={e.name}
      min={1}
      actions={[
        {
          label: t("check"),
          icon: RefreshCw,
          onSelect: check,
          disabled: checking,
        },
      ]}
    >
      <Button variant="outline" onClick={check} disabled={checking}>
        {checking && <Spinner className="size-4" />}
        {t("check")}
      </Button>
    </RowActions>
  );
}

/** One extension, for the instance admin: where it shows, what it may do, its settings, data and activity. */
export function ExtensionDetail({
  extension: e,
  openHref,
  activity,
}: {
  extension: InstalledExtension;
  // Its first page, when the viewer may open one; `outsideTeam` for a page of the instance.
  openHref: { href: string; outsideTeam: boolean } | null;
  activity: React.ReactNode;
}) {
  const t = useTranslations("platform.extensions");
  const router = useRouter();
  const params = useSearchParams();
  const [removing, setRemoving] = React.useState(false);

  const tabs = TABS.filter((id) => id !== "settings" || hasSettings(e));
  const tab = params.get("tab") as TabId;
  const active = tabs.includes(tab) ? tab : "overview";
  function selectTab(next: string) {
    window.history.replaceState(
      null,
      "",
      next === "overview" ? window.location.pathname : `?tab=${next}`,
    );
  }

  return (
    <div className="space-y-3">
      <ExtensionHeader extension={e}>
        {openHref && (
          <Button asChild variant="outline">
            <Link href={openHref.href} outsideTeam={openHref.outsideTeam}>
              {t("detail.open")}
            </Link>
          </Button>
        )}
        {e.origin === "profile" ? (
          <CheckForUpdates extension={e} />
        ) : (
          <RowKebab
            title={e.name}
            actions={[
              {
                label: t("uninstall"),
                icon: Trash2,
                destructive: true,
                onSelect: () => setRemoving(true),
              },
            ]}
          />
        )}
      </ExtensionHeader>
      {e.problem && (
        <WarningNotice tone="destructive" title={t("incompatibleHint")}>
          <span className="text-balance">
            {t(`incompatibleBody.${e.problem.needs}`, {
              version: e.problem.version,
            })}
          </span>
        </WarningNotice>
      )}
      {e.worker && e.status === "active" && (
        <WorkerNotice
          name={e.name}
          worker={e.worker}
          onResume={async () => {
            const res = await resumeExtension(e.id);
            if (res.ok) router.refresh();
            return res;
          }}
        />
      )}
      <Tabs value={active} onValueChange={selectTab} className="space-y-3">
        <div className="border-b border-border">
          <UnderlineTabsList>
            {tabs.map((id) => (
              <UnderlineTabsTrigger key={id} value={id}>
                {id === "settings"
                  ? t("settings.menu")
                  : t(`detail.tabs.${id}`)}
              </UnderlineTabsTrigger>
            ))}
          </UnderlineTabsList>
        </div>
        <TabsContent value="overview">
          <Overview extension={e} onEdit={() => selectTab("settings")} />
        </TabsContent>
        {/* Kept while hidden: what was typed survives a look at another tab. */}
        <TabsContent
          value="settings"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          {hasSettings(e) && <ExtensionSettings extension={e} />}
        </TabsContent>
        <TabsContent value="activity">{activity}</TabsContent>
      </Tabs>
      <Uninstall
        extension={e}
        open={removing}
        onOpenChange={setRemoving}
        onDone={() => router.replace("/settings/extensions")}
      />
    </div>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card className="space-y-3 p-4 sm:p-5">
      <div className="flex min-h-5 items-center justify-between gap-3">
        <h2 className={titleClass.group}>{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}

const Rows = ({ children }: { children: React.ReactNode }) => (
  <ul className="-mx-3">{children}</ul>
);

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="text-sm text-balance text-muted-foreground">{children}</p>
);

export function Overview({
  extension: e,
  onEdit,
}: {
  extension: InstalledExtension;
  onEdit: () => void;
}) {
  const t = useTranslations("platform.extensions.detail");
  const tx = useTranslations("platform.extensions");
  const ti = useTranslations("platform.extensions.install");
  const ts = useTranslations("shared.schedule");
  const f = useFormats();
  const [details, setDetails] = React.useState(false);
  const places = [
    ...e.pages.map((p) => ({
      icon: p.area === "team" ? PanelLeft : Settings2,
      text: t(`found.${p.area}`, { title: p.title }),
    })),
    ...e.slots.map((slot) => ({ icon: Box, text: tx(placeKey(slot)) })),
    ...e.schedules.map((cron) => ({
      icon: Clock,
      text: t("found.schedule", { when: describeCron(cron, ts) ?? cron }),
    })),
  ];
  const settingLabels = Object.fromEntries(
    e.settings.map((s) => [s.name, s.label]),
  );
  const max = (e.quotaMb ?? 0) * 1024 * 1024;
  const used = e.dataBytes ?? 0;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <Section title={t("found.title")}>
          {places.length > 0 ? (
            <Rows>
              {places.map((p) => (
                <PlainRow key={p.text} icon={p.icon} details={false}>
                  {p.text}
                </PlainRow>
              ))}
            </Rows>
          ) : (
            <Empty>{t("found.none")}</Empty>
          )}
        </Section>
        {e.settings.length > 0 && (
          <Section
            title={tx("settings.menu")}
            action={
              <Button variant="outline" size="sm" onClick={onEdit}>
                {t("edit")}
              </Button>
            }
          >
            <dl className="space-y-3 text-sm">
              {e.settings.map((s) => (
                <div key={s.name} className="space-y-1">
                  <dt className="text-xs text-muted-foreground">{s.label}</dt>
                  <dd className="break-words">
                    {!s.set
                      ? t("notSet")
                      : s.type === "secret"
                        ? "••••••••••••"
                        : s.value}
                  </dd>
                </div>
              ))}
            </dl>
          </Section>
        )}
        <Section title={t("data.title")}>
          {e.quotaMb === null ? (
            <Empty>{t("data.none")}</Empty>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-muted-foreground">{t("data.used")}</span>
                <span className="tabular-nums">
                  {t("data.of", { used: f.bytes(used), max: f.bytes(max) })}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <Fill
                  className="h-full rounded-full bg-primary"
                  width={`${Math.min(100, (used / max) * 100)}%`}
                />
              </div>
            </div>
          )}
        </Section>
      </div>
      <Section
        title={ti("permissions")}
        action={
          e.permissions.length > 0 && (
            <DetailsToggle
              open={details}
              onToggle={() => setDetails(!details)}
            />
          )
        }
      >
        {e.permissions.length > 0 ? (
          <Rows>
            {[false, true].map((destinations) => (
              <PermissionRows
                key={String(destinations)}
                permissions={e.permissions}
                settingLabels={settingLabels}
                destinations={destinations}
                details={details}
              />
            ))}
          </Rows>
        ) : (
          <Empty>{ti("noPermissions")}</Empty>
        )}
      </Section>
    </div>
  );
}

function Uninstall({
  extension: e,
  open,
  onOpenChange,
  onDone,
}: {
  extension: InstalledExtension;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const t = useTranslations("platform.extensions");
  const [deleteData, setDeleteData] = React.useState(false);
  return (
    <ConfirmAction
      open={open}
      onOpenChange={(v) => {
        setDeleteData(false);
        onOpenChange(v);
      }}
      title={t("uninstallTitle", { name: e.name })}
      description={t(
        e.dataBytes === null ? "uninstallBody" : "uninstallBodyData",
        { name: e.name },
      )}
      extra={
        e.dataBytes !== null && (
          <UninstallDataChoice
            name={e.name}
            bytes={e.dataBytes}
            deleteData={deleteData}
            onChange={setDeleteData}
          />
        )
      }
      confirmLabel={t("uninstall")}
      successMessage={t(deleteData ? "uninstalledDataDeleted" : "uninstalled", {
        name: e.name,
      })}
      onConfirm={async () => {
        const res = await gqlAction(
          `mutation UninstallExtension($id: ID!, $deleteData: Boolean) { uninstallExtension(id: $id, deleteData: $deleteData) }`,
          { id: e.id, deleteData },
        );
        if (res.ok) onDone();
        return res;
      }}
    />
  );
}
