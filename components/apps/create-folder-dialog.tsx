"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FolderColorPicker } from "@/components/apps/folder-color-picker";
import { gqlAction } from "@/lib/graphql-client";

export function CreateFolderDialog({
  open,
  onOpenChange,
  onCreated,
  description,
  parentId = null,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated?: (folderId: string) => void | Promise<void>;
  description?: React.ReactNode;
  parentId?: string | null;
}) {
  const t = useTranslations("overview.createFolder");
  const tc = useTranslations("common");
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [color, setColor] = React.useState<string | null>(null);

  function reset() {
    setName("");
    setColor(null);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    create();
  }

  function create() {
    if (!name.trim()) return;
    const typed = { name, color };
    onOpenChange(false);
    reset();
    void (async () => {
      const res = await gqlAction<
        { createFolder: { id: string } },
        { id: string }
      >(
        `mutation($name: String!, $color: String, $parentId: ID) { createFolder(name: $name, color: $color, parentId: $parentId) { id } }`,
        { name: typed.name, color: typed.color, parentId },
        (d) => d.createFolder,
      );
      if (res.ok) {
        if (onCreated && res.data) await onCreated(res.data.id);
        toast.success(t("created"));
      } else {
        setName(typed.name);
        setColor(typed.color);
        onOpenChange(true);
        toast.error(res.error);
      }
      router.refresh();
    })();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {description ?? t("description")}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-folder-name">{t("name")}</Label>
              <Input
                id="new-folder-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label>{t("colour")}</Label>
              <FolderColorPicker
                value={color}
                onChange={setColor}
                idPrefix="new-folder"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              {t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
