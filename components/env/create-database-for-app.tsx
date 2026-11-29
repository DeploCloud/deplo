"use client";

import * as React from "react";
import { toast } from "sonner";
import { Boxes, Layers, Lock, Plus, Server as ServerIcon } from "lucide-react";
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
import { FieldLabel } from "@/components/ui/info-tip";
import { Label } from "@/components/ui/label";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { AppLogo } from "@/components/shared/project-logo";
import { connectedToast } from "@/components/storage/database-link-form";
import {
  DatabaseCredentials,
  DatabaseExpose,
  DatabaseNameAndEngine,
  useDatabaseFields,
} from "@/components/storage/database-fields";
import { DEFAULT_LINK_KEY } from "@/lib/databases/link";
import { KEY_RE } from "@/lib/env-file";
import { gqlAction } from "@/lib/graphql-client";
import { useRouter } from "@/lib/nav";

/** Where a database made for this app goes: its own server (or cluster) and Environment. */
export interface AppNewDatabase {
  appName: string;
  appLogo: string | null;
  serverId: string;
  place: string;
  environment: string | null;
  onCluster: boolean;
  canExposePorts: boolean;
}

const slugOf = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// The Storage dialog with the app fixed: the database lands beside it and is connected at once.
export function CreateDatabaseForApp({
  appId,
  target,
  takenKeys,
  onCreated,
}: {
  appId: string;
  target: AppNewDatabase;
  takenKeys: string[];
  onCreated: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const f = useDatabaseFields(
    (type) => `${slugOf(target.appName) || "app"}-${type}`,
  );
  const [typedKey, setTypedKey] = React.useState<string | null>(null);
  const key = (typedKey ?? DEFAULT_LINK_KEY[f.type]).trim();
  const keyValid = KEY_RE.test(key);
  const replaces = keyValid && takenKeys.includes(key);
  const exposeReady = target.onCluster || !f.exposed || f.portValid;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const input = f.values(!target.onCluster);
      const res = await gqlAction(
        /* GraphQL */ `
          mutation (
            $appId: String!
            $key: String!
            $input: CreateDatabaseForAppInput!
          ) {
            createDatabaseForApp(appId: $appId, key: $key, input: $input) {
              id
            }
          }
        `,
        { appId, key, input },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setOpen(false);
      onCreated();
      connectedToast(`Created ${input.name} and connected it as ${key}`, appId);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-9 shrink-0">
          <Plus className="size-4" />
          New database
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create database</DialogTitle>
          <DialogDescription>
            A managed database for {target.appName}, connected to it as soon as
            it is created.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <AnimatedHeight className="space-y-4" scroll={false}>
            <div className="grid grid-cols-2 gap-3">
              <Fixed label="App">
                <AppLogo logo={target.appLogo} size={18} />
                <span className="truncate text-foreground">
                  {target.appName}
                </span>
              </Fixed>
              <div className="space-y-2">
                <FieldLabel
                  htmlFor="db-var"
                  info="Your app reads the connection string from this variable. Production only."
                  docs="databases.connect"
                >
                  Variable
                </FieldLabel>
                <Input
                  id="db-var"
                  value={typedKey ?? DEFAULT_LINK_KEY[f.type]}
                  onChange={(e) => setTypedKey(e.target.value)}
                  spellCheck={false}
                  aria-invalid={key !== "" && !keyValid}
                  className="font-mono"
                />
              </div>
            </div>
            {replaces && (
              <p className="text-xs text-warning">
                {target.appName} already has {key}: connecting replaces it.
              </p>
            )}
            <DatabaseNameAndEngine f={f} />
            <DatabaseCredentials f={f} />
            <div className="grid grid-cols-2 gap-3">
              <Fixed label={target.onCluster ? "Cluster" : "Server"}>
                {target.onCluster ? (
                  <Boxes className="size-4 shrink-0" />
                ) : (
                  <ServerIcon className="size-4 shrink-0" />
                )}
                <span className="truncate text-foreground">{target.place}</span>
              </Fixed>
              <Fixed label="Environment">
                <Layers className="size-4 shrink-0" />
                <span className="truncate text-foreground">
                  {target.environment ?? "None"}
                </span>
              </Fixed>
            </div>
            {!target.onCluster && (
              <DatabaseExpose
                f={f}
                serverId={target.serverId}
                canExposePorts={target.canExposePorts}
              />
            )}
          </AnimatedHeight>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || !f.name.trim() || !keyValid || !exposeReady}
            >
              Create and connect
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// A value the dialog shows but does not let you change: it follows the app.
function Fixed({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Label>{label}</Label>
      <div className="flex h-9 items-center gap-2 rounded-lg bg-field px-3 text-sm text-muted-foreground max-md:h-11">
        {children}
        <Lock
          className="ml-auto size-3.5 shrink-0"
          aria-label="Follows the app"
        />
      </div>
    </div>
  );
}
