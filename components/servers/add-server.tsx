"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Plus, ServerCog } from "lucide-react";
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
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { DocsLink } from "@/components/ui/docs-link";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { Label } from "@/components/ui/label";
import { FieldLabel } from "@/components/ui/info-tip";
import { CommandLine } from "@/components/shared/code-block";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import {
  ServerTeamAccess,
  accessIsComplete,
  type ServerAccess,
  type TeamOption,
} from "./server-team-access";
import { ServerRoleOptions } from "./server-role-options";
import { UnencryptedConsent } from "./unencrypted-consent";
import { Spinner } from "@/components/ui/spinner";

export function AddServer({
  autoOpen = false,
  teams = [],
  open: controlledOpen,
  onOpenChange,
  trigger = true,
  unencrypted = false,
  hosting = false,
}: {
  /** Hosting profile: staff may accept a server that cannot keep container users apart. */
  hosting?: boolean;
  /** This Deplo is on an http address, so the install travels in clear. */
  unencrypted?: boolean;
  autoOpen?: boolean;
  teams?: TeamOption[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: boolean;
} = {}) {
  const t = useTranslations("servers.add");
  const tc = useTranslations("common");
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
  const [sharedIds, setSharedIds] = React.useState(false);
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
    setSharedIds(false);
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
            ...(hosting && sharedIds ? { acceptSharedUserIds: true } : {}),
          },
        },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (!res.data) return;
      toast.success(t("registered", { name: name.trim() }));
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
            {t("trigger")}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ServerCog className="size-4" />
            {t("title")}
          </DialogTitle>
          <DialogDescription>
            {command ? t("commandDescription") : t("description")}
          </DialogDescription>
        </DialogHeader>

        <form className="grid gap-8" onSubmit={onSubmit}>
          <AnimatedHeight className="grid gap-4" scroll={false}>
            {command ? (
              <div className="space-y-2">
                <Label>{t("commandLabel")}</Label>
                <CommandLine command={command} />
                <p className="text-xs text-muted-foreground">
                  {t("commandNote")}
                </p>
                {command.includes("http://") ? (
                  <p className="text-xs text-warning">{t("httpWarning")}</p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="srv-name">{t("nameLabel")}</Label>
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
                  <FieldLabel info={t("roleInfo")} docs="servers.role">
                    {t("roleLabel")}
                  </FieldLabel>
                  <ServerRoleOptions
                    value={role}
                    onChange={setRole}
                    disabled={() => pending}
                  />
                </div>
                {hosting && (
                  <Accordion type="single" collapsible>
                    <AccordionItem value="advanced" className="border-none">
                      <AccordionTrigger className="py-2 text-sm">
                        {tc("advanced")}
                      </AccordionTrigger>
                      <AccordionContent className="pt-2 pb-0">
                        <label className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground">
                          <Checkbox
                            checked={sharedIds}
                            onCheckedChange={(v) => setSharedIds(v === true)}
                            disabled={pending}
                            className="mt-0.5"
                          />
                          <span>
                            <span className="block font-medium text-balance">
                              {t("sharedUserIdsLabel")}
                            </span>
                            <span className="mt-1 block text-xs text-balance text-muted-foreground">
                              {t("sharedUserIdsHint")}{" "}
                              <DocsLink topic="hosting.serverSecurity" />
                            </span>
                          </span>
                        </label>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                )}
                {unencrypted && (
                  <UnencryptedConsent
                    checked={accepted}
                    onCheckedChange={setAccepted}
                    disabled={pending}
                  />
                )}
              </div>
            )}
          </AnimatedHeight>
          {command ? (
            <DialogFooter>
              <Button onClick={() => setOpen(false)}>{tc("done")}</Button>
            </DialogFooter>
          ) : (
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={pending}
              >
                {tc("cancel")}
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
                    {t("submit")}
                  </span>
                  {pending && (
                    <Spinner className="col-start-1 row-start-1 size-4" />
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
