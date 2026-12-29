"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Dices, Eye, EyeOff } from "lucide-react";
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
import { SimpleTooltip } from "@/components/ui/tooltip";
import { usePendingCreate } from "@/components/shared/pending-create";
import { gqlAction } from "@/lib/graphql-client";
import { generatePassword } from "@/lib/password-policy";
import type { BasicAuthUserDTO } from "@/lib/data/basic-auth";

export function BasicAuthDialog({
  open,
  onOpenChange,
  appId,
  editing,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  appId: string;
  editing: BasicAuthUserDTO | null;
}) {
  const t = useTranslations("app.basicAuth");
  const tc = useTranslations("common");
  const [username, setUsername] = React.useState(editing?.username ?? "");
  const [password, setPassword] = React.useState("");
  const [visible, setVisible] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const { create } = usePendingCreate();
  const router = useRouter();

  function close() {
    onOpenChange(false);
    setUsername(editing?.username ?? "");
    setPassword("");
    setVisible(false);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit();
  }

  function submit() {
    if (editing) {
      startTransition(async () => {
        const res = await gqlAction<{
          updateBasicAuthUserPassword: { id: string };
        }>(
          `mutation($id: ID!, $password: String!) {
              updateBasicAuthUserPassword(id: $id, password: $password) { id }
            }`,
          { id: editing.id, password },
        );
        if (res.ok) {
          toast.success(t("dialog.updated"));
          close();
        } else {
          toast.error(res.error);
        }
        router.refresh();
      });
      return;
    }

    const typed = { username: username.trim(), password };
    close();
    create(
      { label: typed.username, note: t("dialog.adding") },
      () =>
        gqlAction<{ addBasicAuthUser: { id: string } }>(
          `mutation($appId: ID!, $username: String!, $password: String!) {
              addBasicAuthUser(appId: $appId, username: $username, password: $password) { id }
            }`,
          { appId, username: typed.username, password: typed.password },
        ),
      {
        success: t("dialog.added"),
        onError: () => {
          setUsername(typed.username);
          setPassword(typed.password);
          onOpenChange(true);
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t("dialog.changeTitle", { username: editing.username })
              : t("dialog.addTitle")}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? t("dialog.changeDescription")
              : t("dialog.addDescription")}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="basic-auth-username">{t("username")}</Label>
              <Input
                id="basic-auth-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="alice"
                className="font-mono text-sm"
                disabled={!!editing}
                autoComplete="off"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="basic-auth-password">{t("passwordLabel")}</Label>
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Input
                    id="basic-auth-password"
                    type={visible ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      editing ? t("dialog.newPassword") : t("passwordLabel")
                    }
                    className="pr-9 font-mono text-sm"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setVisible((v) => !v)}
                    aria-label={
                      visible ? tc("password.hide") : tc("password.show")
                    }
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {visible ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
                <SimpleTooltip content={t("dialog.generate")}>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="shrink-0"
                    aria-label={t("dialog.generate")}
                    onClick={() => {
                      setPassword(generatePassword());
                      setVisible(true);
                    }}
                  >
                    <Dices className="size-4" />
                  </Button>
                </SimpleTooltip>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={pending}>
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                pending || !password.trim() || (!editing && !username.trim())
              }
            >
              {pending ? t("dialog.saving") : tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
