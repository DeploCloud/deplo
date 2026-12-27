"use client";

import Link from "@/components/ui/link";
import { toast } from "sonner";
import { Copy, MoreHorizontal, RefreshCw, Settings2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { copyText } from "@/lib/clipboard";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useServerHealth } from "./server-health-provider";
import type { ServerCardData } from "./server-card";

/** A server's own menu on its card. */
export function ServerMenu({ server }: { server: ServerCardData }) {
  const t = useTranslations("servers.menu");
  const tc = useTranslations("common");
  const { checkOne, isChecking } = useServerHealth();
  const href = `/settings/servers/${server.id}`;

  return (
    <div
      data-card-actions
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t("label")}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem
            onSelect={() => checkOne(server.id)}
            disabled={isChecking(server.id)}
          >
            <RefreshCw className="size-4" />
            {t("checkStatus")}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={href} className="cursor-pointer">
              <Settings2 className="size-4" />
              {t("manage")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void copyText(server.ip).then(
                (ok) => ok && toast.success(tc("copied")),
              )
            }
          >
            <Copy className="size-4" />
            {t("copyAddress")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
