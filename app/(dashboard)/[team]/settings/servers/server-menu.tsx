"use client";

import Link from "@/components/ui/link";
import { toast } from "sonner";
import { Copy, MoreHorizontal, RefreshCw, Settings2 } from "lucide-react";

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
          <Button variant="ghost" size="icon-sm" aria-label="Server menu">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem
            onSelect={() => checkOne(server.id)}
            disabled={isChecking(server.id)}
          >
            <RefreshCw className="size-4" />
            Check status
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={href} className="cursor-pointer">
              <Settings2 className="size-4" />
              Manage
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void navigator.clipboard
                .writeText(server.ip)
                .then(() => toast.success("Copied"))
            }
          >
            <Copy className="size-4" />
            Copy address
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
