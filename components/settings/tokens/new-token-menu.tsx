"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import {
  Plus,
  FileText,
  KeyRound,
  ShieldAlert,
  Eye,
  Rocket,
  Bot,
  Workflow,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { TOKEN_PRESETS, type TokenPresetId } from "@/lib/token-presets";

export const TOKEN_PRESET_ICON: Record<TokenPresetId, LucideIcon> = {
  readonly: Eye,
  ci: Rocket,
  mcp: Bot,
  automation: Workflow,
  agent: WandSparkles,
  root: ShieldAlert,
};

export const CUSTOM_TOKEN_ICON = KeyRound;

export function NewTokenMenu() {
  const t = useTranslations("tokens.newMenu");
  const tp = useTranslations("tokens.presets");
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm">
          <Plus className="size-4" />
          {t("button")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuItem
          className="cursor-pointer"
          onSelect={() => router.push("/settings/tokens/new")}
        >
          <FileText className="size-4" />
          <span className="flex flex-col">
            <span>{t("scratch")}</span>
            <span className="text-xs leading-relaxed text-muted-foreground">
              {t("scratchHint")}
            </span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("template")}</DropdownMenuLabel>
        {TOKEN_PRESETS.map((p) => {
          const Icon = TOKEN_PRESET_ICON[p.id];
          return (
            <DropdownMenuItem
              key={p.id}
              className="cursor-pointer"
              onSelect={() =>
                router.push(`/settings/tokens/new?preset=${p.id}`)
              }
            >
              <Icon className="size-4 self-start" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{tp(`${p.id}.name`)}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">
                  {tp(`${p.id}.description`)}
                </span>
              </span>
              <span className="shrink-0 self-start text-xs text-muted-foreground tabular-nums">
                {p.capabilities.filter((c) => c !== "view").length}
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
