"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldLabel } from "@/components/ui/info-tip";
import { GitProviderMark } from "@/components/shared/brand-icons";
import { gqlAction } from "@/lib/graphql-client";
import type { GitProviderChoice } from "@/lib/types/git";
import { Spinner } from "@/components/ui/spinner";

export function ConnectGitProviderDialog({
  provider,
  isInstanceAdmin,
  next,
  onClose,
  onConnected,
}: {
  provider: GitProviderChoice;
  isInstanceAdmin: boolean;
  next?: string | null;
  onClose: () => void;
  onConnected?: (id: string) => void;
}) {
  const t = useTranslations("integrations.git.connectDialog");
  const tg = useTranslations("integrations.git");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [label, setLabel] = React.useState("");
  const [baseUrl, setBaseUrl] = React.useState(provider.defaultBaseUrl ?? "");
  const [username, setUsername] = React.useState(provider.defaultUsername);
  const [token, setToken] = React.useState("");
  const [allowPrivate, setAllowPrivate] = React.useState(false);

  const canSubmit = Boolean(baseUrl.trim() && token.trim() && !pending);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    startTransition(async () => {
      const res = await gqlAction<
        { connectGitProvider: { id: string } },
        { id: string }
      >(
        `mutation ($input: ConnectGitProviderInput!) {
          connectGitProvider(input: $input) { id label }
        }`,
        {
          input: {
            provider: provider.id,
            label: label.trim() || provider.label,
            baseUrl: baseUrl.trim(),
            username: username.trim(),
            token: token.trim(),
            allowPrivateEndpoint: allowPrivate,
          },
        },
        (d) => d.connectGitProvider,
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(t("connected"));
      onClose();
      if (res.data) onConnected?.(res.data.id);
      if (next) router.push(next);
      else router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <GitProviderMark provider={provider.id} className="size-7" />
            {t("title", { provider: provider.label })}
          </DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="space-y-4">
            <div className="space-y-2">
              <FieldLabel
                htmlFor="git-base-url"
                info={t("addressInfo")}
                docs="git.connectionType"
              >
                {t("address")}
              </FieldLabel>
              <Input
                id="git-base-url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://git.example.com"
                autoFocus
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <FieldLabel
                  htmlFor="git-username"
                  info={t("usernameInfo")}
                  docs="git.connectionType"
                >
                  {tg("username")}
                </FieldLabel>
                <Input
                  id="git-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={provider.defaultUsername || "your-username"}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="git-label">{tg("name")}</FieldLabel>
                <Input
                  id="git-label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={provider.label}
                />
              </div>
            </div>

            <div className="space-y-2">
              <FieldLabel htmlFor="git-token">{t("token")}</FieldLabel>
              <Input
                id="git-token"
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={provider.id === "gitlab" ? "glpat-" : undefined}
                autoComplete="off"
              />
              {provider.tokenScopes && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("needs", { scopes: provider.tokenScopes })}{" "}
                  {provider.tokenHelpUrl && (
                    <a
                      href={provider.tokenHelpUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline underline-offset-2 hover:text-foreground"
                    >
                      {t("createOne")}
                    </a>
                  )}
                </p>
              )}
            </div>

            {isInstanceAdmin && (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border p-3 text-sm">
                <Checkbox
                  checked={allowPrivate}
                  onCheckedChange={(v) => setAllowPrivate(v === true)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">{t("privateTitle")}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {t("privateHint")}
                  </span>
                </span>
              </label>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose} disabled={pending}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {pending && <Spinner className="size-4" />}
              {tg("connect")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
