"use client";

import * as React from "react";
import { Server, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { ExtensionIcon } from "@/components/layout/extension-pages";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import type { ExtensionPermissionGroup } from "@/lib/data/roles/extension-grants";
import { settingsPermission } from "@/lib/extensions/settings-permission";
import { RowNotice, Section, ToggleRow } from "./section-shell";

function Group({
  value,
  title,
  icon,
  children,
}: {
  value: string;
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <AccordionItem value={value} className="border-none">
      <AccordionTrigger className="px-1 py-1 text-xs text-muted-foreground hover:no-underline">
        <span className="flex min-w-0 items-center gap-1.5 font-medium">
          {icon}
          <span className="truncate">{title}</span>
        </span>
      </AccordionTrigger>
      <AccordionContent className="space-y-2 pt-1 pb-1 text-foreground">
        {children}
      </AccordionContent>
    </AccordionItem>
  );
}

const SERVERS = "servers";

export function PermissionsSection({
  admin,
  onAdminChange,
  exposePorts,
  onExposePortsChange,
  mountHostVolumes,
  onMountHostVolumesChange,
  configureTraefik,
  onConfigureTraefikChange,
  extensionGroups,
  extensionGrants,
  onExtensionGrantsChange,
  ready,
  isSelf,
  ownerLocked,
  ownerFlagsLocked,
}: {
  admin: boolean;
  onAdminChange: (v: boolean) => void;
  exposePorts: boolean;
  onExposePortsChange: (v: boolean) => void;
  mountHostVolumes: boolean;
  onMountHostVolumesChange: (v: boolean) => void;
  configureTraefik: boolean;
  onConfigureTraefikChange: (v: boolean) => void;
  extensionGroups: ExtensionPermissionGroup[];
  extensionGrants: string[];
  onExtensionGrantsChange: (v: string[]) => void;
  // The saved grants are in: a group opens by itself only if something in it is on.
  ready: boolean;
  isSelf: boolean;
  ownerLocked: boolean;
  ownerFlagsLocked: boolean;
}) {
  const t = useTranslations("account.userEditor.permissions");
  const tm = useTranslations("members");
  const tg = useTranslations("permissions.grants");
  const granted = React.useMemo(
    () => new Set(extensionGrants),
    [extensionGrants],
  );
  const setGrant = (name: string, on: boolean) => {
    const next = new Set(granted);
    if (on) next.add(name);
    else next.delete(name);
    onExtensionGrantsChange([...next]);
  };
  const [open, setOpen] = React.useState<string[]>([]);
  const opened = React.useRef(false);
  React.useEffect(() => {
    if (!ready || opened.current) return;
    opened.current = true;
    setOpen([
      ...(exposePorts || mountHostVolumes || configureTraefik ? [SERVERS] : []),
      ...extensionGroups
        .filter((g) => g.permissions.some((p) => granted.has(p.name)))
        .map((g) => g.slug),
    ]);
  }, [
    ready,
    exposePorts,
    mountHostVolumes,
    configureTraefik,
    extensionGroups,
    granted,
  ]);

  return (
    <Section
      icon={ShieldCheck}
      title={t("title")}
      info={t("info")}
      docs="instance.admin"
    >
      <div>
        <ToggleRow
          title={tm("instanceAdmin")}
          info={t("adminInfo")}
          docs="instance.admin"
          checked={admin}
          disabled={isSelf || ownerFlagsLocked}
          onChange={onAdminChange}
          attached={ownerFlagsLocked || isSelf || admin}
        />
        {ownerFlagsLocked || isSelf ? (
          <RowNotice tone={ownerFlagsLocked ? "warning" : "muted"}>
            {ownerFlagsLocked ? t("ownerAlwaysAdmin") : t("notYourOwn")}
          </RowNotice>
        ) : (
          admin && <RowNotice tone="muted">{t("adminIncludes")}</RowNotice>
        )}
      </div>

      <Accordion type="multiple" value={open} onValueChange={setOpen}>
        <Group
          value={SERVERS}
          title={t("servers")}
          icon={<Server aria-hidden className="size-3.5 shrink-0" />}
        >
          <ToggleRow
            title={t("ports")}
            info={t("portsInfo")}
            docs="hostAccess.ports"
            checked={admin || exposePorts}
            disabled={admin || ownerLocked}
            onChange={onExposePortsChange}
          />
          <ToggleRow
            title={tg("mountHostVolumes")}
            info={t("foldersInfo")}
            docs="hostAccess.gated"
            checked={admin || mountHostVolumes}
            disabled={admin || ownerLocked}
            onChange={onMountHostVolumesChange}
          />
          <ToggleRow
            title={t("traefik")}
            info={t("traefikInfo")}
            docs="instance.admin"
            checked={admin || configureTraefik}
            disabled={admin || ownerLocked}
            onChange={onConfigureTraefikChange}
          />
        </Group>

        {extensionGroups.map((g) => (
          <Group
            key={g.slug}
            value={g.slug}
            title={t("extension", { name: g.name })}
            icon={
              <ExtensionIcon url={g.iconUrl} className="size-3.5 shrink-0" />
            }
          >
            {g.permissions.map((p) => (
              <ToggleRow
                key={p.name}
                title={p.label}
                info={t(
                  p.name === settingsPermission(g.slug)
                    ? "extensionSettingsInfo"
                    : "extensionInfo",
                  { name: g.name },
                )}
                checked={admin || granted.has(p.name)}
                disabled={admin || ownerLocked}
                onChange={(on) => setGrant(p.name, on)}
              />
            ))}
          </Group>
        ))}
      </Accordion>
    </Section>
  );
}
