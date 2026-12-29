"use client";

import { ChevronDown, Database, Plus, Share2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { SlotMenuItems } from "@/components/extensions/slot-panel";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type AddKind = "shared" | "database";

const MORE = [
  { kind: "shared", icon: Share2 },
  { kind: "database", icon: Database },
] as const;

// The left half adds a row in the list; the chevron opens what is picked, not typed.
export function EnvAddButton({
  appId,
  onAdd,
  onMore,
  disabled,
  size = "default",
}: {
  appId: string;
  onAdd: () => void;
  onMore: (kind: AddKind) => void;
  disabled?: boolean;
  size?: "sm" | "default";
}) {
  const t = useTranslations("env");
  return (
    <div className="flex shrink-0 gap-px">
      <Button
        size={size}
        disabled={disabled}
        onClick={onAdd}
        className="rounded-r-none"
      >
        <Plus className="size-4" />
        {t("fields.add")}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size={size}
            disabled={disabled}
            aria-label={t("addButton.more")}
            className="rounded-l-none px-2.5 data-[state=open]:bg-primary-hover"
          >
            <ChevronDown className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          {MORE.map(({ kind, icon: Icon }) => (
            <DropdownMenuItem
              key={kind}
              onSelect={() => onMore(kind)}
              className="items-start gap-3 py-2"
            >
              <Icon className="mt-0.5 text-muted-foreground" />
              <div>
                <p className="text-sm">{t(`fields.${kind}`)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(`addButton.${kind}Hint`)}
                </p>
              </div>
            </DropdownMenuItem>
          ))}
          <SlotMenuItems slot="app.variables" id={appId} on={{ appId }} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
