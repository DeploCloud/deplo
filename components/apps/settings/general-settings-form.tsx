"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useSettingsLoading } from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Image as ImageIcon, Wand2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldLabel } from "@/components/ui/info-tip";
import { DisabledTip } from "@/components/ui/tooltip";
import { AppLogo } from "@/components/shared/project-logo";
import {
  LOGO_ACCEPT_ATTR,
  LOGO_IMAGE_TYPES,
  MAX_LOGO_BYTES,
  MAX_LOGO_STRING_LEN,
} from "@/lib/apps/logo-shared";
import {
  ImageCropDialog,
  isCroppableLogo,
} from "@/components/shared/image-crop-dialog";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { githubWaitLine, useRetryAt } from "@/components/shared/live-state";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

export function GeneralSettingsForm({
  appId,
  name: initialName,
  logo: initialLogo,
  logoTone: initialTone,
  detectable = false,
}: {
  appId: string;
  name: string;
  logo: string | null;
  logoTone?: "dark" | "light" | null;
  detectable?: boolean;
}) {
  const t = useTranslations("appSettings.general");
  const tc = useTranslations("common");
  const ts = useTranslations("shared.avatar");
  const tn = useTranslations("newApp.details");
  const f = useFormats();
  const [picked, setPicked] = React.useState<File | null>(null);
  const logoInputRef = React.useRef<HTMLInputElement>(null);
  const [detecting, startDetect] = React.useTransition();
  const [wait, noteWait] = useRetryAt();
  const loading = useSettingsLoading();

  const name = useSavedDraft(initialName, {
    anchor: "app-name",
    problem: (v) => (v.trim() ? null : t("nameRequired")),
    save: (v) =>
      gqlAction(
        `mutation($id: ID!, $name: String!) { renameApp(id: $id, name: $name) { id } }`,
        { id: appId, name: v.trim() },
      ),
  });
  const logoDraft = useSavedDraft(initialLogo, {
    anchor: "app-logo",
    save: (v) =>
      gqlAction(
        `mutation($id: ID!, $logo: String) { updateAppLogo(id: $id, logo: $logo) { id } }`,
        { id: appId, logo: v },
      ),
  });
  const logo = logoDraft.value;
  const tone = logoDraft.dirty ? null : (initialTone ?? null);
  const saveLogo = logoDraft.set;

  async function pickLogo(file: File) {
    if (
      !LOGO_IMAGE_TYPES.includes(file.type as (typeof LOGO_IMAGE_TYPES)[number])
    ) {
      toast.error(t("unsupported"));
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      toast.error(t("tooLarge", { size: f.bytes(MAX_LOGO_BYTES) }));
      return;
    }
    if (await isCroppableLogo(file)) {
      setPicked(file);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUri = typeof reader.result === "string" ? reader.result : "";
      if (!dataUri) {
        toast.error(t("unreadable"));
        return;
      }
      saveLogo(dataUri);
    };
    reader.onerror = () => toast.error(t("unreadable"));
    reader.readAsDataURL(file);
  }

  function detectFromSource() {
    startDetect(async () => {
      const res = await gqlAction(
        `mutation($id: ID!) { findAppLogo(id: $id) }`,
        { id: appId },
        (d: { findAppLogo: string }) => d.findAppLogo,
      );
      noteWait(res.ok ? null : res);
      if (res.ok) saveLogo(res.data ?? null);
      else toast.error(res.error);
    });
  }

  return (
    <>
      <Card>
        <CardContent className="space-y-6 pt-6">
          <div id="app-logo" className="space-y-3">
            <div className="flex items-center gap-2">
              <FieldLabel info={t("logoInfo")}>{t("logo")}</FieldLabel>
              <ChangedDot show={logoDraft.dirty} />
            </div>
            <div className="flex flex-wrap items-center gap-4">
              {loading ? (
                <Skeleton className="size-12 shrink-0 rounded-md" />
              ) : (
                <AppLogo logo={logo} tone={tone} size={48} />
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => logoInputRef.current?.click()}
                >
                  <ImageIcon className="size-4" />
                  {logo ? t("replace") : t("upload")}
                </Button>
                {detectable && (
                  <DisabledTip content={wait && githubWaitLine(wait)}>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={detectFromSource}
                      disabled={detecting || wait !== null}
                    >
                      {detecting ? (
                        <Spinner className="size-4" />
                      ) : (
                        <Wand2 className="size-4" />
                      )}
                      {t("detect")}
                    </Button>
                  </DisabledTip>
                )}
                {logo && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    onClick={() => saveLogo(null)}
                  >
                    {tc("remove")}
                  </Button>
                )}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(detectable ? "formatsDetect" : "formats", {
                size: f.bytes(MAX_LOGO_BYTES),
              })}
            </p>
            <ImageCropDialog
              file={picked}
              variant="logo"
              onClose={() => setPicked(null)}
              onCropped={(dataUri) => {
                setPicked(null);
                if (dataUri.length > MAX_LOGO_STRING_LEN) {
                  toast.error(ts("tooLarge"));
                  return;
                }
                saveLogo(dataUri);
              }}
            />
            <input
              ref={logoInputRef}
              type="file"
              accept={LOGO_ACCEPT_ATTR}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void pickLogo(file);
                e.target.value = "";
              }}
            />
          </div>

          <div
            id="app-name"
            className="max-w-md space-y-2 border-t border-border pt-6"
          >
            <Label htmlFor="app-name-input" className="flex items-center gap-2">
              {tn("nameLabel")}
              <ChangedDot show={name.dirty} />
            </Label>
            <Input
              id="app-name-input"
              value={name.value}
              onChange={(e) => name.set(e.target.value)}
              aria-invalid={name.problem != null}
            />
            {name.problem && (
              <p className="text-sm text-destructive">{name.problem}</p>
            )}
          </div>
        </CardContent>
      </Card>
    </>
  );
}
