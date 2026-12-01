"use client";

import { Skeleton } from "@/components/ui/skeleton";
import {
  LoadingText,
  useSettingsLoading,
} from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { toast } from "sonner";
import { Image as ImageIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldLabel } from "@/components/ui/info-tip";
import { DatabaseLogo } from "@/components/storage/database-logo";
import { DB_NAMES } from "@/components/storage/db-engines";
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
import { gqlAction } from "@/lib/graphql-client";
import type { DatabaseDTO } from "@/lib/data/databases/rows";

export function DatabaseGeneralSettings({ db }: { db: DatabaseDTO }) {
  const [picked, setPicked] = React.useState<File | null>(null);
  const logoInputRef = React.useRef<HTMLInputElement>(null);

  const name = useSavedDraft(db.name, {
    anchor: "db-name-row",
    problem: (v) => (v.trim() ? null : "The database needs a name"),
    save: (v) =>
      gqlAction(
        `mutation($id: String!, $name: String!) { renameDatabase(id: $id, name: $name) { id name } }`,
        { id: db.id, name: v.trim() },
      ),
  });
  const logoDraft = useSavedDraft(db.logo, {
    anchor: "db-logo",
    save: (v) =>
      gqlAction(
        `mutation($id: String!, $logo: String) { updateDatabaseLogo(id: $id, logo: $logo) { id } }`,
        { id: db.id, logo: v },
      ),
  });
  const logo = logoDraft.value;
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

  const engine = DB_NAMES[db.type] ?? db.type;
  const loading = useSettingsLoading();

  return (
    <>
      <Card>
        <CardContent className="space-y-6 pt-6">
          <div id="db-logo" className="space-y-3">
            <div className="flex items-center gap-2">
              <FieldLabel
                info={`Shown for this database on the dashboard. Defaults to the ${engine} logo - upload an image to use your own`}
              >
                Logo
              </FieldLabel>
              <ChangedDot show={logoDraft.dirty} />
            </div>
            <div className="flex flex-wrap items-center gap-4">
              {loading ? (
                <Skeleton className="size-12 shrink-0 rounded-md" />
              ) : (
                <DatabaseLogo type={db.type} logo={logo} size={48} />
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
              {formatBytes(MAX_LOGO_BYTES)}. Remove it to go back to the{" "}
              <LoadingText>{engine}</LoadingText> logo.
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
            id="db-name-row"
            className="max-w-md space-y-2 border-t border-border pt-6"
          >
            <Label htmlFor="db-name" className="flex items-center gap-2">
              Database name
              <ChangedDot show={name.dirty} />
            </Label>
            <Input
              id="db-name"
              value={name.value}
              onChange={(e) => name.set(e.target.value)}
              aria-invalid={name.problem != null}
            />
            {name.problem && (
              <p className="text-sm text-destructive">{name.problem}</p>
            )}
            <p className="text-xs text-muted-foreground">
              A label for the dashboard. The connection string keeps pointing at{" "}
              <code className="font-mono">
                <LoadingText>{db.host}</LoadingText>
              </code>{" "}
              - renaming never restarts the database or changes how apps reach
              it.
            </p>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
