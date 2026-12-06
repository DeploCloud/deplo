"use client";

import * as React from "react";
import { Plus, Server as ServerIcon } from "lucide-react";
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
  DatabaseCredentials,
  DatabaseExpose,
  DatabaseNameAndEngine,
  useDatabaseFields,
} from "./database-fields";
import {
  EnvironmentCombobox,
  NO_ENVIRONMENT,
  type EnvironmentOption,
} from "./environment-combobox";

export function CreateDatabase({
  servers,
  environments = [],
  canCreate,
  canExposePorts = false,
  autoOpen = false,
  size = "default",
}: {
  servers: {
    id: string;
    name: string;
    isDeploHost: boolean;
  }[];
  environments?: EnvironmentOption[];
  canCreate: boolean;
  canExposePorts?: boolean;
  autoOpen?: boolean;
  size?: "sm" | "default";
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(
    autoOpen && canCreate && servers.length > 0,
  );
  const { create } = usePendingCreate();
  const f = useDatabaseFields();

  React.useEffect(() => {
    if (autoOpen) router.replace("/storage", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [serverId, setServerId] = React.useState<string>(servers[0]?.id ?? "");
  const [environmentId, setEnvironmentId] =
    React.useState<string>(NO_ENVIRONMENT);

  const noServers = servers.length === 0;
  const blocked = !canCreate
    ? "You don't have permission to create databases"
    : noServers
      ? "Provision a server first"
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
      serverId: effectiveServerId || null,
      environmentId: environmentId === NO_ENVIRONMENT ? null : environmentId,
    };
    const restore = f.snapshot();
    setOpen(false);
    f.reset();
    create(
      { label: typed.name, note: `Creating ${DB_NAMES[typed.type]}…` },
      () =>
        gqlAction<{ createDatabase: { id: string } }, { id: string }>(
          `mutation($input: CreateDatabaseInput!) {
          createDatabase(input: $input) { id }
        }`,
          { input: typed },
          (d) => d.createDatabase,
        ),
      {
        success: `Database ${typed.name} is provisioning`,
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
                New database
              </Button>
            </span>
          ) : (
            <DialogTrigger asChild>
              <Button size={size}>
                <Plus className="size-4" />
                New database
              </Button>
            </DialogTrigger>
          )}
        </TooltipTrigger>
        <TooltipContent>
          {blocked ?? "Create a managed database"}
        </TooltipContent>
      </Tooltip>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create database</DialogTitle>
          <DialogDescription>
            Spin up a managed database container on your server.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <AnimatedHeight className="space-y-4" scroll={false}>
            <DatabaseNameAndEngine f={f} />
            <DatabaseCredentials f={f} />
            {servers.length > 1 && (
              <div className="space-y-2">
                <Label>Server</Label>
                <Select value={effectiveServerId} onValueChange={setServerId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a server" />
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
                  info="Apps reach this database by name only from the same environment and the same server: a network does not span machines."
                  docs="network.isolation"
                >
                  Environment
                </FieldLabel>
                <EnvironmentCombobox
                  value={environmentId}
                  onChange={setEnvironmentId}
                  environments={environments}
                />
              </div>
            )}
            <DatabaseExpose
              f={f}
              serverId={effectiveServerId}
              canExposePorts={canExposePorts}
            />
          </AnimatedHeight>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!f.name.trim() || !effectiveServerId || !exposeReady}
            >
              Create database
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
