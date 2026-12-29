"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Users, Webhook } from "lucide-react";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { WarningNotice } from "@/components/shared/warning-notice";
import { useLastShown } from "@/components/shared/use-last-shown";
import { Badge } from "@/components/ui/badge";
import type {
  StagedPackage,
  StagedUserPermission,
} from "@/lib/data/extensions/packages";
import type { SettingChange } from "@/lib/data/extensions/settings";
import { isDestination } from "@/lib/extensions/plain";
import { ROLE_DEFAULTS } from "@/lib/membership-shared";
import type { ActionResult } from "@/lib/result";
import {
  DetailsToggle,
  PermissionRows,
  PlainList,
  PlainRow,
} from "./plain-permissions";
import {
  missingSettings,
  settingChanges,
  SettingsFields,
  type SettingsDraft,
} from "./settings-fields";

/** One confirm grants the whole manifest, said in plain sentences; "Show details" opens the exact names. */
export function InstallDialog({
  staged,
  onClose,
  onInstall,
}: {
  staged: StagedPackage | null;
  onClose: () => void;
  onInstall: (
    p: StagedPackage,
    settings: SettingChange[],
  ) => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("platform.extensions");
  const ti = useTranslations("platform.extensions.install");
  const install = staged && !staged.update ? staged : null;
  const shown = useLastShown(install);
  const [draft, setDraft] = React.useState<SettingsDraft>({});
  return (
    <ConfirmAction
      open={install !== null}
      onOpenChange={(open) => {
        if (open) return;
        setDraft({});
        onClose();
      }}
      variant="default"
      title={shown ? ti("title", { name: shown.name }) : ""}
      description={
        shown
          ? t("by", { version: shown.version, author: shown.author.name })
          : ""
      }
      confirmLabel={ti("confirm")}
      confirmDisabled={
        !shown || missingSettings(shown.settings, draft).length > 0
      }
      successMessage={shown ? ti("done", { name: shown.name }) : undefined}
      extra={
        shown && (
          <InstallDetails staged={shown} draft={draft} onDraft={setDraft} />
        )
      }
      onConfirm={() =>
        onInstall(shown!, settingChanges(shown!.settings, draft))
      }
    />
  );
}

export function InstallDetails({
  staged,
  draft = {},
  onDraft = () => {},
}: {
  staged: StagedPackage;
  draft?: SettingsDraft;
  onDraft?: (draft: SettingsDraft) => void;
}) {
  const te = useTranslations("platform.extensions");
  const ti = useTranslations("platform.extensions.install");
  const [details, setDetails] = React.useState(false);
  const can = staged.permissions.filter((p) => !isDestination(p));
  return (
    <div className="space-y-4">
      {!staged.verified && (
        <WarningNotice title={ti("unverifiedTitle")}>
          <span className="text-balance">{ti("unverifiedBody")}</span>
        </WarningNotice>
      )}
      <SettingsFields
        settings={staged.settings}
        draft={draft}
        onChange={onDraft}
      />
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-medium">{ti("permissions")}</p>
          <DetailsToggle
            open={details}
            onToggle={() => setDetails((d) => !d)}
          />
        </div>
        {can.length === 0 ? (
          <p className="text-sm text-muted-foreground">{ti("noPermissions")}</p>
        ) : (
          <PlainList>
            <PermissionRows
              permissions={can}
              settingLabels={staged.settingLabels}
              destinations={false}
              details={details}
            />
          </PlainList>
        )}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">{ti("destinations")}</p>
        {can.length === staged.permissions.length ? (
          <p className="text-sm text-muted-foreground">
            {ti("noDestinations")}
          </p>
        ) : (
          <PlainList>
            <PermissionRows
              permissions={staged.permissions}
              settingLabels={staged.settingLabels}
              destinations
              details={details}
            />
          </PlainList>
        )}
      </div>
      {staged.webhooks.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{ti("webhooks")}</p>
          <PlainList>
            {staged.webhooks.map((w) => (
              <PlainRow
                key={w.id}
                icon={Webhook}
                details={details}
                detail={w.id}
              >
                {w.label}
                {w.sync && (
                  <Badge variant="secondary" className="ms-2 align-middle">
                    {te("webhookSync")}
                  </Badge>
                )}
              </PlainRow>
            ))}
          </PlainList>
        </div>
      )}
      {staged.userPermissions.length > 0 && (
        <div className="space-y-2">
          <div className="space-y-1">
            <p className="text-sm font-medium">{ti("functions")}</p>
            <p className="text-xs text-balance text-muted-foreground">
              {ti("functionsHint")}
            </p>
          </div>
          <PlainList>
            {staged.userPermissions.map((p) => (
              <UserPermissionRow key={p.name} p={p} details={details} />
            ))}
          </PlainList>
        </div>
      )}
    </div>
  );
}

/** A function permission: its label, where it reaches and which built-in roles get it. */
export function UserPermissionRow({
  p,
  details,
  removed = false,
}: {
  p: StagedUserPermission;
  details: boolean;
  removed?: boolean;
}) {
  const tu = useTranslations("platform.extensions.update");
  return (
    <PlainRow icon={Users} details={details} detail={p.name}>
      <span className="block">{p.label}</span>
      <span className="block text-xs text-muted-foreground">
        {removed ? tu("takenFromAll") : <UserPermissionScope p={p} />}
      </span>
    </PlainRow>
  );
}

/** Its reach and the roles it goes to by default, kept whole on a line each. */
export function UserPermissionScope({ p }: { p: StagedUserPermission }) {
  const ti = useTranslations("platform.extensions.install");
  return (
    <>
      <span className="inline-block">
        {ti(`reach.${p.reach}`)}
        {" ·"}
      </span>{" "}
      <span className="inline-block">
        {p.reach === "instance"
          ? ti("adminsOnly")
          : p.roles.length
            ? ti("givenTo", {
                roles: p.roles.map((r) => ROLE_DEFAULTS[r].name).join(", "),
              })
            : ti("givenToNone")}
      </span>
    </>
  );
}
