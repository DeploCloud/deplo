"use client";

import * as React from "react";
import { toast } from "sonner";
import { Building2, User } from "lucide-react";
import { useTranslations } from "next-intl";
import type { VariantProps } from "class-variance-authority";
import { Button, buttonVariants } from "@/components/ui/button";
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
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import { GitHubIcon, GitProviderMark } from "@/components/shared/brand-icons";
import { gqlAction } from "@/lib/graphql-client";
import { Spinner } from "@/components/ui/spinner";

export function useGithubConnect() {
  const t = useTranslations("newApp.github");
  const [pending, startTransition] = React.useTransition();

  const connect = React.useCallback(
    (org?: string) => {
      const owner = typeof org === "string" && org.trim() ? org.trim() : null;
      startTransition(async () => {
        const res = await gqlAction<
          {
            startGithubConnect: {
              actionUrl: string;
              manifest: string;
              state: string;
            } | null;
          },
          { actionUrl: string; manifest: string; state: string } | null
        >(
          `mutation ($org: String, $returnTo: String) { startGithubConnect(org: $org, returnTo: $returnTo) { actionUrl manifest state } }`,
          {
            org: owner,
            returnTo: window.location.pathname + window.location.search,
          },
          (d) => d.startGithubConnect,
        );
        if (!res.ok || !res.data) {
          toast.error(res.ok ? t("connectFailed") : res.error);
          return;
        }
        const { actionUrl, manifest, state } = res.data;
        const form = document.createElement("form");
        form.method = "POST";
        form.action = actionUrl;
        for (const [name, value] of [
          ["manifest", manifest],
          ["state", state],
        ] as const) {
          const input = document.createElement("input");
          input.type = "hidden";
          input.name = name;
          input.value = value;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
      });
    },
    [startTransition, t],
  );

  return { connect, pending };
}

export function useGithubOwnerConnect() {
  const t = useTranslations("newApp.github");
  const { connect, pending } = useGithubConnect();
  const [orgOpen, setOrgOpen] = React.useState(false);

  const items = (
    <>
      <DropdownMenuItem onSelect={() => connect()}>
        <User className="size-4" />
        {t("personal")}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => setOrgOpen(true)}>
        <Building2 className="size-4" />
        {t("organization")}
      </DropdownMenuItem>
    </>
  );

  const dialog = orgOpen ? (
    <GithubOrgDialog
      onClose={() => setOrgOpen(false)}
      onConnect={(org) => connect(org)}
    />
  ) : null;

  return { items, dialog, pending, connect };
}

function GithubOrgDialog({
  onClose,
  onConnect,
}: {
  onClose: () => void;
  onConnect: (org: string) => void;
}) {
  const t = useTranslations("newApp.github");
  const tc = useTranslations("common");
  const [org, setOrg] = React.useState("");

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <GitProviderMark provider="github" className="size-7" />
            {t("orgTitle")}
          </DialogTitle>
          <DialogDescription>{t("orgDescription")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!org.trim()) return;
            onConnect(org.trim());
          }}
        >
          <div className="space-y-2">
            <FieldLabel
              htmlFor="github-org"
              info={t("orgInfo")}
              docs="git.github"
            >
              {t("organization")}
            </FieldLabel>
            <Input
              id="github-org"
              value={org}
              onChange={(e) => setOrg(e.target.value)}
              placeholder={t("orgPlaceholder")}
              autoFocus
              autoComplete="off"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!org.trim()}>
              {tc("continue")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function GithubConnectButton({
  label,
  variant = "default",
  size,
  className,
}: {
  label?: string;
  variant?: VariantProps<typeof buttonVariants>["variant"];
  size?: VariantProps<typeof buttonVariants>["size"];
  className?: string;
}) {
  const t = useTranslations("newApp.github");
  const { items, dialog, pending } = useGithubOwnerConnect();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant={variant}
            size={size}
            className={className}
            disabled={pending}
          >
            {pending ? (
              <Spinner className="size-4" />
            ) : (
              <GitHubIcon className="size-4" />
            )}
            {label ?? t("connect")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-52">
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  );
}
