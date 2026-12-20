"use client";

import { useTranslations } from "next-intl";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { WarningNotice } from "@/components/shared/warning-notice";
import { useLastShown } from "@/components/shared/use-last-shown";
import type { StagedPackage } from "@/lib/data/extension-packages";
import { ROLE_DEFAULTS } from "@/lib/membership-shared";
import type { ActionResult } from "@/lib/result";

/** One confirm grants the whole manifest; the names shown are the manifest's own. */
export function InstallDialog({
  staged,
  onClose,
  onInstall,
}: {
  staged: StagedPackage | null;
  onClose: () => void;
  onInstall: (p: StagedPackage) => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("platform.extensions");
  const ti = useTranslations("platform.extensions.install");
  const shown = useLastShown(staged);
  return (
    <ConfirmAction
      open={staged !== null}
      onOpenChange={(v) => !v && onClose()}
      variant="default"
      title={shown ? ti("title", { name: shown.name }) : ""}
      description={
        shown
          ? t("by", { version: shown.version, author: shown.author.name })
          : ""
      }
      confirmLabel={ti("confirm")}
      successMessage={shown ? ti("done", { name: shown.name }) : undefined}
      extra={shown && <InstallDetails staged={shown} />}
      onConfirm={() => onInstall(shown!)}
    />
  );
}

export function InstallDetails({ staged }: { staged: StagedPackage }) {
  const ti = useTranslations("platform.extensions.install");
  return (
    <div className="space-y-4">
      {!staged.verified && (
        <WarningNotice title={ti("unverifiedTitle")}>
          <span className="text-balance">{ti("unverifiedBody")}</span>
        </WarningNotice>
      )}
      <div className="space-y-2">
        <p className="text-sm font-medium">{ti("permissions")}</p>
        {staged.permissions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{ti("noPermissions")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {staged.permissions.map((p) => (
              <li key={p} className="px-3 py-2 font-mono text-xs break-all">
                {p}
              </li>
            ))}
          </ul>
        )}
      </div>
      {staged.userPermissions.length > 0 && (
        <div className="space-y-2">
          <div className="space-y-1">
            <p className="text-sm font-medium">{ti("functions")}</p>
            <p className="text-xs text-balance text-muted-foreground">
              {ti("functionsHint")}
            </p>
          </div>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {staged.userPermissions.map((p) => (
              <li key={p.name} className="space-y-1 px-3 py-2">
                <p className="text-sm text-balance">{p.label}</p>
                <p className="text-xs text-muted-foreground">
                  <span className="inline-block">
                    {ti(`reach.${p.reach}`)}
                    {" ·"}
                  </span>{" "}
                  <span className="inline-block">
                    {p.reach === "instance"
                      ? ti("adminsOnly")
                      : p.roles.length
                        ? ti("givenTo", {
                            roles: p.roles
                              .map((r) => ROLE_DEFAULTS[r].name)
                              .join(", "),
                          })
                        : ti("givenToNone")}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
