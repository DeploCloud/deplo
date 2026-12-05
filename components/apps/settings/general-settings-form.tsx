"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useSettingsLoading } from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { toast } from "sonner";
import { Image as ImageIcon, Loader2, Wand2 } from "lucide-react";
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
import { formatBytes } from "@/lib/utils";
import { githubWaitLine, useRetryAt } from "@/components/shared/live-state";
import { gqlAction } from "@/lib/graphql-client";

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
  const [picked, setPicked] = React.useState<File | null>(null);
  const logoInputRef = React.useRef<HTMLInputElement>(null);
  const [detecting, startDetect] = React.useTransition();
  const [wait, noteWait] = useRetryAt();
  const loading = useSettingsLoading();

  const name = useSavedDraft(initialName, {
    anchor: "app-name",
    problem: (v) => (v.trim() ? null : "The app needs a name"),
    save: (v) =>
      gqlAction(
        `mutation($id: String!, $name: String!) { renameApp(id: $id, name: $name) { id } }`,
        { id: appId, name: v.trim() },
      ),
  });
  const logoDraft = useSavedDraft(initialLogo, {
    anchor: "app-logo",
    save: (v) =>
      gqlAction(
        `mutation($id: String!, $logo: String) { updateAppLogo(id: $id, logo: $logo) { id } }`,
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
      toast.error("Unsupported image - use PNG, JPEG, WebP, GIF or SVG");
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      toast.error(`Image too large (max ${formatBytes(MAX_LOGO_BYTES)})`);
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
        toast.error("Could not read image");
        return;
      }
      saveLogo(dataUri);
    };
    reader.onerror = () => toast.error("Could not read image");
    reader.readAsDataURL(file);
  }

  function detectFromSource() {
    startDetect(async () => {
      const res = await gqlAction(
        `mutation($id: String!) { findAppLogo(id: $id) }`,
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
              <FieldLabel info="Shown for this app on the dashboard. Set automatically from this app's own favicon - replace it any time">
                Logo
              </FieldLabel>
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
                  {logo ? "Replace image" : "Upload image"}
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
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Wand2 className="size-4" />
                      )}
                      Detect from source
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
                    Remove
                  </Button>
                )}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              PNG, JPEG, WebP, GIF, SVG or ICO · up to{" "}
              {formatBytes(MAX_LOGO_BYTES)}
              {detectable ? ", or detect this app's own favicon" : ""}.
            </p>
            <ImageCropDialog
              file={picked}
              variant="logo"
              onClose={() => setPicked(null)}
              onCropped={(dataUri) => {
                setPicked(null);
                if (dataUri.length > MAX_LOGO_STRING_LEN) {
                  toast.error("That image is too large");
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
              App name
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
