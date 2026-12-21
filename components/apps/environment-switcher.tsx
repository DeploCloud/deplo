"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Check,
  ChevronDown,
  Boxes,
  Plus,
  MoreHorizontal,
  Pencil,
  Star,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";

export interface EnvironmentOption {
  id: string;
  name: string;
  isDefault: boolean;
}

export function EnvironmentSwitcher({
  projectId,
  view,
  environments,
  selectedId,
  canManage = false,
}: {
  projectId: string;
  view: "grid" | "list";
  environments: EnvironmentOption[];
  selectedId: string;
  canManage?: boolean;
}) {
  const t = useTranslations("overview.environments");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [addOpen, setAddOpen] = React.useState(false);
  const [addName, setAddName] = React.useState("");
  const [renameFor, setRenameFor] = React.useState<EnvironmentOption | null>(
    null,
  );
  const [renameName, setRenameName] = React.useState("");
  const [deleteFor, setDeleteFor] = React.useState<EnvironmentOption | null>(
    null,
  );

  const {
    visible: envs,
    remove,
    restore,
  } = useOptimisticRemove(environments, (e) => e.id);

  const selected = envs.find((e) => e.id === selectedId);

  function select(envId: string) {
    if (envId === selectedId) return;
    const params = new URLSearchParams();
    params.set("project", projectId);
    params.set("env", envId);
    if (view === "list") params.set("view", "list");
    router.replace(`/?${params.toString()}`);
  }

  function onAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    add();
  }

  function add() {
    const typed = addName.trim();
    if (!typed) return;
    setAddOpen(false);
    setAddName("");
    void (async () => {
      const res = await gqlAction(
        `mutation($projectId: ID!, $name: String!) { createEnvironment(projectId: $projectId, name: $name) { id } }`,
        { projectId, name: typed },
      );
      if (res.ok) toast.success(t("added"));
      else {
        setAddName(typed);
        setAddOpen(true);
        toast.error(res.error);
      }
      router.refresh();
    })();
  }

  function onRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    rename();
  }

  function rename() {
    if (!renameFor || !renameName.trim()) return;
    const target = renameFor;
    const next = renameName.trim();
    setRenameFor(null);
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!, $name: String!) { renameEnvironment(id: $id, name: $name) }`,
        { id: target.id, name: next },
      );
      if (res.ok) toast.success(t("renamed"));
      else {
        setRenameName(next);
        setRenameFor(target);
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  function makeDefault(env: EnvironmentOption) {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!) { setDefaultEnvironment(id: $id) }`,
        { id: env.id },
      );
      if (res.ok) {
        toast.success(t("nowDefault", { name: env.name }));
        router.refresh();
      } else toast.error(res.error);
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-9 gap-2">
            <Boxes className="size-4 text-muted-foreground" />
            <span className="max-w-32 truncate">
              {selected?.name ?? t("environment")}
            </span>
            <ChevronDown className="size-3.5 opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {envs.map((e) => {
            const isSelected = e.id === selectedId;
            return (
              <div key={e.id} className="group flex items-center gap-0.5">
                <DropdownMenuItem
                  className="flex-1 cursor-pointer"
                  onSelect={() => select(e.id)}
                >
                  <Check
                    className={cn(
                      "size-4",
                      isSelected ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <span className="flex-1 truncate">{e.name}</span>
                </DropdownMenuItem>
                {e.isDefault ? (
                  <SimpleTooltip content={t("default")}>
                    <span
                      role="img"
                      aria-label={t("default")}
                      className="flex size-7 shrink-0 items-center justify-center"
                    >
                      <Star className="size-4 fill-current" />
                    </span>
                  </SimpleTooltip>
                ) : (
                  canManage && (
                    <SimpleTooltip content={t("makeDefault")}>
                      <button
                        type="button"
                        aria-label={t("makeDefault")}
                        disabled={pending}
                        onClick={() => makeDefault(e)}
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-colors outline-none group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100"
                      >
                        <Star className="size-4" />
                      </button>
                    </SimpleTooltip>
                  )
                )}
                {canManage && (
                  <DropdownMenuSub>
                    <DropdownMenuPrimitive.SubTrigger asChild>
                      <button
                        type="button"
                        aria-label={t("manage", { name: e.name })}
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus:bg-accent data-[state=open]:bg-accent"
                      >
                        <MoreHorizontal className="size-4" />
                      </button>
                    </DropdownMenuPrimitive.SubTrigger>
                    <DropdownMenuSubContent className="w-44">
                      <DropdownMenuItem
                        className="cursor-pointer"
                        onSelect={() => {
                          setRenameFor(e);
                          setRenameName(e.name);
                        }}
                      >
                        <Pencil className="size-4" />
                        {t("rename")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="cursor-pointer"
                        disabled={e.isDefault || pending}
                        onSelect={() => makeDefault(e)}
                      >
                        <Star className="size-4" />
                        {t("makeDefault")}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        className="cursor-pointer"
                        disabled={e.isDefault}
                        onSelect={() => setDeleteFor(e)}
                      >
                        <Trash2 className="size-4" />
                        {t("delete")}
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
              </div>
            );
          })}
          {canManage && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="cursor-pointer"
                onSelect={() => setAddOpen(true)}
              >
                <Plus className="size-4" />
                {t("new")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog
        open={addOpen}
        onOpenChange={(o) => {
          setAddOpen(o);
          if (!o) setAddName("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("new")}</DialogTitle>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onAddSubmit}>
            <div className="space-y-2">
              <Label htmlFor="add-env-name">{t("name")}</Label>
              <Input
                id="add-env-name"
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                placeholder={t("namePlaceholder")}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setAddOpen(false)}
                disabled={pending}
              >
                {tc("cancel")}
              </Button>
              <Button type="submit" disabled={pending || !addName.trim()}>
                {pending ? t("adding") : t("add")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={renameFor != null}
        onOpenChange={(o) => !o && setRenameFor(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("renameTitle")}</DialogTitle>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onRenameSubmit}>
            <div className="space-y-2">
              <Label htmlFor="rename-env-name">{t("name")}</Label>
              <Input
                id="rename-env-name"
                value={renameName}
                onChange={(e) => setRenameName(e.target.value)}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setRenameFor(null)}
                disabled={pending}
              >
                {tc("cancel")}
              </Button>
              <Button type="submit" disabled={pending || !renameName.trim()}>
                {pending ? t("saving") : tc("save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmAction
        open={deleteFor != null}
        onOpenChange={(o) => !o && setDeleteFor(null)}
        title={t("deleteTitle")}
        description={t("deleteBody", {
          name: deleteFor?.name ?? t("thisEnvironment"),
        })}
        confirmLabel={t("deleteConfirm")}
        successMessage={t("deleted")}
        optimistic
        onConfirm={async () => {
          const id = deleteFor!.id;
          remove(id);
          const res = await gqlAction(
            `mutation($id: ID!) { deleteEnvironment(id: $id) }`,
            { id },
          );
          if (!res.ok) restore(id);
          router.refresh();
          return res;
        }}
      />
    </>
  );
}
