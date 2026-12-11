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
import { DocsLink } from "@/components/ui/docs-link";

export function CreateProjectDialog({
  open,
  onOpenChange,
  onCreated,
  description,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated?: (projectId: string) => Promise<void>;
  description?: React.ReactNode;
}) {
  const t = useTranslations("overview.createProject");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [name, setName] = React.useState("");
  const [color, setColor] = React.useState<string | null>(null);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    create();
  }

  function create() {
    if (!name.trim()) return;
    startTransition(async () => {
      const res = await gqlAction<{ createProject: { id: string } }>(
        `mutation($name: String!, $color: String) { createProject(name: $name, color: $color) { id } }`,
        { name: name.trim(), color },
      );
      if (res.ok) {
        toast.success(t("created"));
        onOpenChange(false);
        setName("");
        setColor(null);
        const created = res.data?.createProject.id;
        if (created && onCreated) await onCreated(created);
        if (created) router.push(`/?project=${created}`);
        router.refresh();
      } else toast.error(res.error);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setName("");
          setColor(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {description ??
              t.rich("description", {
                strong: (c) => <strong>{c}</strong>,
              })}{" "}
            <DocsLink topic="projects.overview" />
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-project-name">{t("name")}</Label>
              <Input
                id="new-project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
                autoFocus
              />
            </div>
            <FolderColorPicker
              value={color}
              onChange={setColor}
              idPrefix="new-project"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending || !name.trim()}>
              {pending ? t("creating") : t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
