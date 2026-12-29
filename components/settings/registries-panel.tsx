"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { MoreHorizontal, Plus, Trash2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldLabel } from "@/components/ui/info-tip";
import { Bone } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { RegistryMark } from "@/components/shared/service-icons";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import {
  PendingCards,
  PendingCreateProvider,
  usePendingCreate,
} from "@/components/shared/pending-create";
import { gqlAction } from "@/lib/graphql-client";
import type { RegistryDTO } from "@/lib/data/registries";
import type { RegistryType } from "@/lib/types/integration";
import { NoRegistryArt } from "@/components/art/settings";

const TYPE_META: Record<
  RegistryType,
  { host: string; userPlaceholder: string }
> = {
  ghcr: { host: "ghcr.io", userPlaceholder: "github-username" },
  dockerhub: { host: "docker.io", userPlaceholder: "docker-username" },
  gitlab: {
    host: "registry.gitlab.com",
    userPlaceholder: "deploy-token-username",
  },
  generic: { host: "", userPlaceholder: "username" },
};

const code = (c: React.ReactNode) => <code className="font-mono">{c}</code>;

export function RegistriesPanel({
  registries,
  loading = false,
}: {
  registries: RegistryDTO[];
  loading?: boolean;
}) {
  return (
    <PendingCreateProvider count={registries.length}>
      <RegistriesBody registries={registries} loading={loading} />
    </PendingCreateProvider>
  );
}

function RegistriesBody({
  registries,
  loading,
}: {
  registries: RegistryDTO[];
  loading: boolean;
}) {
  const t = useTranslations("integrations.registries");
  const tc = useTranslations("common");
  const router = useRouter();
  const [addOpen, setAddOpen] = React.useState(false);
  const [addKey, setAddKey] = React.useState(0);
  const [deleting, setDeleting] = React.useState<RegistryDTO | null>(null);
  const {
    visible: rows,
    remove,
    restore,
  } = useOptimisticRemove(registries, (r) => r.id);
  const { pending } = usePendingCreate();

  return (
    <div className="space-y-6" aria-busy={loading || undefined}>
      <PageHeader
        docs="registries.overview"
        title={t("title")}
        description={t("description")}
        actions={
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="size-4" />
            {t("add")}
          </Button>
        }
      />

      {rows.length === 0 && pending.length === 0 ? (
        <Bone box loading={loading} className="w-full rounded-xl">
          <EmptyState
            className={loading ? "w-full" : undefined}
            graphic={<NoRegistryArt />}
            title={t("emptyTitle")}
            docs="registries.add"
            description={t("emptyDescription")}
          />
        </Bone>
      ) : (
        <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => (
            <RegistryCard
              key={r.id}
              registry={r}
              onRemove={() => setDeleting(r)}
            />
          ))}
          <PendingCards lines={1} />
        </div>
      )}

      <AddRegistryDialog
        key={addKey}
        open={addOpen}
        onOpenChange={setAddOpen}
        onCreated={() => setAddKey((k) => k + 1)}
      />

      <ConfirmAction
        open={deleting !== null}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={t("removeTitle")}
        description={t("removeDescription")}
        confirmLabel={tc("remove")}
        successMessage={t("removed")}
        optimistic
        onConfirm={async () => {
          const id = deleting!.id;
          remove(id);
          const res = await gqlAction(
            `mutation($id: ID!) { deleteRegistry(id: $id) }`,
            { id },
          );
          if (!res.ok) restore(id);
          router.refresh();
          return res;
        }}
      />
    </div>
  );
}

function RegistryCard({
  registry,
  onRemove,
}: {
  registry: RegistryDTO;
  onRemove: () => void;
}) {
  const tc = useTranslations("common");
  const ts = useTranslations("shared");
  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <RegistryMark type={registry.type} className="size-10" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{registry.name}</p>
          <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
            {registry.username}@{registry.registryUrl}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-mr-1 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label={ts("actionsFor", { name: registry.name })}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem variant="destructive" onSelect={onRemove}>
              <Trash2 className="size-4" />
              {tc("remove")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </Card>
  );
}

function AddRegistryDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: () => void;
}) {
  const t = useTranslations("integrations.registries");
  const tc = useTranslations("common");
  const { create } = usePendingCreate();
  const [name, setName] = React.useState("");
  const [type, setType] = React.useState<RegistryType>("ghcr");
  const [registryUrl, setRegistryUrl] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const id = React.useId();

  const meta = TYPE_META[type];

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit();
  }

  function submit() {
    const input = {
      name,
      type,
      registryUrl: registryUrl.trim() || undefined,
      username,
      password,
    };
    onOpenChange(false);
    create(
      { label: name || t(`types.${type}`), note: t("adding") },
      () =>
        gqlAction(
          `mutation($input: AddRegistryInput!) { addRegistry(input: $input) }`,
          { input },
        ),
      {
        success: t("added"),
        onSuccess: onCreated,
        onError: () => onOpenChange(true),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("add")}</DialogTitle>
          <DialogDescription>{t("dialogDescription")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`${id}-name`}>{t("name")}</Label>
              <Input
                id={`${id}-name`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <FieldLabel
                  htmlFor={`${id}-type`}
                  info={t("typeInfo")}
                  docs="registries.add"
                >
                  {t("type")}
                </FieldLabel>
                <Select
                  value={type}
                  onValueChange={(v) => setType(v as RegistryType)}
                >
                  <SelectTrigger id={`${id}-type`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(TYPE_META) as RegistryType[]).map((k) => (
                      <SelectItem key={k} value={k}>
                        <span className="flex items-center gap-2">
                          <RegistryMark type={k} className="size-5" />
                          {t(`types.${k}`)}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <FieldLabel
                  htmlFor={`${id}-host`}
                  info={t.rich("hostInfo", { code })}
                  docs="registries.add"
                >
                  {t("host")}
                </FieldLabel>
                <Input
                  id={`${id}-host`}
                  value={registryUrl}
                  onChange={(e) => setRegistryUrl(e.target.value)}
                  placeholder={meta.host || "registry.example.com"}
                  className="font-mono text-sm"
                />
              </div>
            </div>
            <div className="space-y-2">
              <FieldLabel
                htmlFor={`${id}-username`}
                info={t("usernameInfo")}
                docs="registries.add"
              >
                {t("username")}
              </FieldLabel>
              <Input
                id={`${id}-username`}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={meta.userPlaceholder}
                className="font-mono text-sm"
              />
            </div>
            <div className="space-y-2">
              <FieldLabel
                htmlFor={`${id}-secret`}
                info={t.rich(`secretInfo.${type}`, {
                  code,
                  strong: (c) => <strong>{c}</strong>,
                })}
                docs="registries.add"
              >
                {t(`secretLabel.${type}`)}
              </FieldLabel>
              <Input
                id={`${id}-secret`}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="font-mono text-sm"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!name.trim() || !username.trim() || !password}
            >
              {t("add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
