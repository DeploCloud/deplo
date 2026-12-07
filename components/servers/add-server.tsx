"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Loader2, Plus, ServerCog } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { Label } from "@/components/ui/label";
import { FieldLabel } from "@/components/ui/info-tip";
import { CommandLine } from "@/components/shared/code-block";
import { Checkbox } from "@/components/ui/checkbox";
import { DocsLink } from "@/components/ui/docs-link";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import {
  ServerTeamAccess,
  accessIsComplete,
  type ServerAccess,
  type TeamOption,
} from "./server-team-access";
import { ServerRoleOptions } from "./server-role-options";

export function AddServer({
  autoOpen = false,
  teams = [],
  open: controlledOpen,
  onOpenChange,
  trigger = true,
  unencrypted = false,
}: {
  /** This Deplo is on an http address, so the install travels in clear. */
  unencrypted?: boolean;
  autoOpen?: boolean;
  teams?: TeamOption[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: boolean;
} = {}) {
  const router = useRouter();
  const [ownOpen, setOwnOpen] = React.useState(autoOpen);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  const [pending, startTransition] = React.useTransition();
  const [name, setName] = React.useState("");
  const [access, setAccess] = React.useState<ServerAccess>({
    allTeams: true,
    teamIds: [],
  });
  const [command, setCommand] = React.useState<string | null>(null);
  const [accepted, setAccepted] = React.useState(false);
  const [role, setRole] = React.useState<"everything" | "build" | "storage">(
    "everything",
  );

  React.useEffect(() => {
    if (autoOpen) router.replace("/settings/servers", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function reset() {
    setName("");
    setAccess({ allTeams: true, teamIds: [] });
    setRole("everything");
    setCommand(null);
    setAccepted(false);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (command) return;
    submit();
  }

  function submit() {
    startTransition(async () => {
      const res = await gqlAction<{
        addServer: { server: { id: string }; installCommand: string };
      }>(
        `mutation AddServer($input: AddServerInput!) {
          addServer(input: $input) {
            server { id }
            installCommand
          }
        }`,
        {
          input: {
            name,
            allTeams: access.allTeams,
            teamIds: access.allTeams ? [] : access.teamIds,
            storageOnly: role === "storage",
            buildOnly: role === "build",
            ...(unencrypted ? { acceptUnencrypted: accepted } : {}),
          },
        },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (!res.data) return;
      toast.success(
        `${name.trim()} registered - run the install command on it`,
      );
      setCommand(res.data.addServer.installCommand);
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      {trigger && (
        <DialogTrigger asChild>
          <Button size="sm">
            <Plus className="size-4" />
            Add
          </Button>
        </DialogTrigger>
      )}
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ServerCog className="size-4" />
            Add a server
          </DialogTitle>
          <DialogDescription>
            {command
              ? "Run this once on the server. The server agent installs itself and calls home."
              : "Name it, then run the install command on it. It connects to Deplo by itself, so there is no address to type."}
          </DialogDescription>
        </DialogHeader>

        <form className="grid gap-8" onSubmit={onSubmit}>
          <AnimatedHeight className="grid gap-4" scroll={false}>
            {command ? (
              <div className="space-y-2">
                <Label>Install command (shown once)</Label>
                <CommandLine command={command} />
                <p className="text-xs text-muted-foreground">
                  The command embeds a single-use token that expires in about an
                  hour. It is shown only now; if you lose it, re-mint one from
                  the server&rsquo;s menu.
                </p>
                {command.includes("http://") ? (
                  <p className="text-xs text-warning">
                    This panel is on an http address, so the installer is
                    downloaded over an unencrypted connection. Give Deplo a
                    domain with HTTPS before adding servers over an untrusted
                    network.
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="srv-name">Display name</Label>
                  <Input
                    id="srv-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="eu-west-1"
                  />
                </div>
                <ServerTeamAccess
                  value={access}
                  teams={teams}
                  onChange={setAccess}
                  disabled={pending}
                />
                <div className="space-y-2">
                  <FieldLabel
                    info="Changes what the install command sets up on the host. Most servers should do everything."
                    docs="servers.role"
                  >
                    What this server is for
                  </FieldLabel>
                  <ServerRoleOptions
                    value={role}
                    onChange={setRole}
                    disabled={() => pending}
                  />
                </div>
                {unencrypted && (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-wash-strong p-3 text-sm leading-relaxed">
                    <Checkbox
                      checked={accepted}
                      onCheckedChange={(v) => setAccepted(v === true)}
                      disabled={pending}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-medium">
                        I understand this server installs over an unencrypted
                        connection
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        This Deplo is on an http address, so anyone between the
                        server and Deplo can swap the installer or take its
                        token. On a network you do not trust, give Deplo a
                        domain with HTTPS first.{" "}
                        <DocsLink topic="servers.add" />
                      </span>
                    </span>
                  </label>
                )}
              </div>
            )}
          </AnimatedHeight>
          {command ? (
            <DialogFooter>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </DialogFooter>
          ) : (
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  pending ||
                  !accessIsComplete(access) ||
                  !name.trim() ||
                  (unencrypted && !accepted)
                }
              >
                <span className="grid place-items-center">
                  <span
                    className={cn(
                      "col-start-1 row-start-1",
                      pending && "invisible",
                    )}
                  >
                    Add server
                  </span>
                  {pending && (
                    <Loader2 className="col-start-1 row-start-1 size-4 animate-spin" />
                  )}
                </span>
              </Button>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
