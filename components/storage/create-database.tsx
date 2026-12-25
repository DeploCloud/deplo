"use client";

import * as React from "react";
import { Plus, Server as ServerIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { ServerRoleHint } from "@/components/shared/server-role-hint";
import { useRouter } from "@/lib/nav";
import { usePendingCreate } from "@/components/shared/pending-create";
import { gqlAction } from "@/lib/graphql-client";
import { DB_NAMES } from "./db-engines";
import {
  DatabaseAdvanced,
  DatabaseNameAndEngine,
  useDatabaseFields,
} from "./database-fields";
import type { NeedsDedicatedIp } from "./database-exposure";
import {
  EnvironmentCombobox,
  NO_ENVIRONMENT,
  type EnvironmentOption,
} from "./environment-combobox";

export function CreateDatabase({
  servers,
  serverChoice = true,
  environments = [],
  canCreate,
  canExposePorts = false,
  needsDedicatedIp,
  autoOpen = false,
  size = "default",
  noServerHint,
}: {
  servers: {
    id: string;
    name: string;
    isDeploHost: boolean;
  }[];
  /** False when Deplo picks the server. */
  serverChoice?: boolean;
  environments?: EnvironmentOption[];
  canCreate: boolean;
  canExposePorts?: boolean;
  needsDedicatedIp?: NeedsDedicatedIp;
  autoOpen?: boolean;
  size?: "sm" | "default";
  noServerHint?: string;
}) {
  const t = useTranslations("databases.create");
  const tf = useTranslations("databases.fields");
  const tc = useTranslations("common");
  const tn = useTranslations("shell.nav.label");
  const router = useRouter();
  const wantsOpen = autoOpen && canCreate && servers.length > 0;
  const [open, setOpen] = React.useState(wantsOpen);
  // A link to ?new=database from this same page changes the prop, not the mount.
  const [asked, setAsked] = React.useState(autoOpen);
  if (asked !== autoOpen) {
    setAsked(autoOpen);
    if (wantsOpen) setOpen(true);
  }
  const { create } = usePendingCreate();
  const f = useDatabaseFields();

  React.useEffect(() => {
    if (autoOpen) router.replace("/storage", { scroll: false });
  }, [autoOpen, router]);
  const [serverId, setServerId] = React.useState<string>(servers[0]?.id ?? "");
  const [environmentId, setEnvironmentId] =
    React.useState<string>(NO_ENVIRONMENT);

  const noServers = servers.length === 0;
  const blocked = !canCreate
    ? t("noPermission")
    : noServers
      ? (noServerHint ?? t("addServerFirst"))
      : null;
  // A soft router.refresh() reconciles `servers` in place, so the mount-only initializer can be stale.
  const effectiveServerId =
    servers.find((s) => s.id === serverId)?.id ?? servers[0]?.id ?? "";
  const exposeReady = !f.exposed || f.portValid;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit();
  }

  function submit() {
    const typed = {
      ...f.values(true),
      serverId: serverChoice ? effectiveServerId || null : null,
      environmentId: environmentId === NO_ENVIRONMENT ? null : environmentId,
    };
    const restore = f.snapshot();
    setOpen(false);
    f.reset();
    create(
      {
        label: typed.name,
        note: t("creating", { engine: DB_NAMES[typed.type] }),
      },
      () =>
        gqlAction<{ createDatabase: { id: string } }, { id: string }>(
          `mutation($input: CreateDatabaseInput!) {
          createDatabase(input: $input) { id }
        }`,
          { input: typed },
          (d) => d.createDatabase,
        ),
      {
        success: t("provisioning", { name: typed.name }),
        onError: () => {
          f.restore(restore);
          setOpen(true);
        },
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          {blocked ? (
            <span tabIndex={0}>
              <Button size={size} disabled>
                <Plus className="size-4" />
                {t("button")}
              </Button>
            </span>
          ) : (
            <DialogTrigger asChild>
              <Button size={size}>
                <Plus className="size-4" />
                {t("button")}
              </Button>
            </DialogTrigger>
          )}
        </TooltipTrigger>
        <TooltipContent>{blocked ?? t("tooltip")}</TooltipContent>
      </Tooltip>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <AnimatedHeight className="space-y-4" scroll={false}>
            <DatabaseNameAndEngine f={f} />
            {serverChoice && servers.length > 1 && (
              <div className="space-y-2">
                <Label>{tf("server")}</Label>
                <Select value={effectiveServerId} onValueChange={setServerId}>
                  <SelectTrigger>
                    <SelectValue placeholder={t("selectServer")} />
                  </SelectTrigger>
                  <SelectContent>
                    {servers.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        <span className="flex items-center gap-2">
                          <ServerIcon className="size-4 text-muted-foreground" />
                          {s.name}
                          <ServerRoleHint isDeploHost={s.isDeploHost} />
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {environments.length > 0 && (
              <div className="space-y-2">
                <FieldLabel
                  info={t("environmentInfo")}
                  docs="network.isolation"
                >
                  {tn("environment")}
                </FieldLabel>
                <EnvironmentCombobox
                  value={environmentId}
                  onChange={setEnvironmentId}
                  environments={environments}
                />
              </div>
            )}
            <DatabaseAdvanced
              f={f}
              serverId={serverChoice ? effectiveServerId : null}
              canExposePorts={canExposePorts}
              needsDedicatedIp={needsDedicatedIp}
            />
          </AnimatedHeight>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!f.name.trim() || !effectiveServerId || !exposeReady}
            >
              {t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
