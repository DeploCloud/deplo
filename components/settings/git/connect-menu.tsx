"use client";

import { useTranslations } from "next-intl";
import { ChevronDown, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BetaChip } from "@/components/shared/beta-chip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { GitProviderMark } from "@/components/shared/brand-icons";
import { useGithubOwnerConnect } from "@/components/apps/github-connect-button";
import type { GitProviderChoice } from "@/lib/types/git";
import { Spinner } from "@/components/ui/spinner";

export function ConnectMenu({
  providers,
  onPick,
}: {
  providers: GitProviderChoice[];
  onPick: (id: string) => void;
}) {
  const t = useTranslations("integrations.git");
  const { items, dialog, pending } = useGithubOwnerConnect();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" disabled={pending}>
            {pending ? (
              <Spinner className="size-4" />
            ) : (
              <Plug className="size-4" />
            )}
            {t("connect")}
            <ChevronDown className="size-3.5 opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <GitProviderMark provider="github" className="size-5" />
              GitHub
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              {items}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          {providers.map((p) => (
            <DropdownMenuItem key={p.id} onSelect={() => onPick(p.id)}>
              <GitProviderMark provider={p.id} className="size-5" />
              {p.label}
              <BetaChip className="ml-auto" />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {dialog}
    </>
  );
}
