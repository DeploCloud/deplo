import * as React from "react";
import { Bell, Mail, Webhook } from "lucide-react";

import { DiscordIcon } from "@/components/shared/brand-icons";
import {
  MicrosoftTeamsIcon,
  SlackIcon,
  TelegramIcon,
} from "@/components/shared/service-icons";
import { cn } from "@/lib/utils";
import type { NotificationChannel } from "@/lib/types/notification";

export interface ChannelBrand {
  bg: string;
  fg: string;
  icon?: React.ComponentType<{ className?: string }>;
  initial?: string;
}

export const CHANNEL_BRAND: Record<NotificationChannel, ChannelBrand> = {
  discord: {
    bg: "#5865F2",
    fg: "#FFFFFF",
    icon: DiscordIcon,
  },
  slack: {
    bg: "#4A154B",
    fg: "#FFFFFF",
    icon: SlackIcon,
  },
  telegram: {
    bg: "#26A5E4",
    fg: "#FFFFFF",
    icon: TelegramIcon,
  },
  msteams: {
    bg: "#6264A7",
    fg: "#FFFFFF",
    icon: MicrosoftTeamsIcon,
  },
  email: {
    bg: "#DC2626",
    fg: "#FFFFFF",
    icon: Mail,
  },
  webhook: {
    bg: "#059669",
    fg: "#FFFFFF",
    icon: Webhook,
  },
  push: {
    bg: "#7C3AED",
    fg: "#FFFFFF",
    icon: Bell,
  },
};

export function ChannelMark({
  channel,
  className,
  iconClassName,
}: {
  channel: NotificationChannel;
  className?: string;
  iconClassName?: string;
}) {
  const brand = CHANNEL_BRAND[channel];
  const Icon = brand.icon;
  return (
    <span
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg",
        className,
      )}
      style={{ backgroundColor: brand.bg, color: brand.fg }}
    >
      {Icon ? (
        <Icon className={cn("size-4.5", iconClassName)} />
      ) : (
        <span
          className={cn("text-sm leading-none font-semibold", iconClassName)}
        >
          {brand.initial}
        </span>
      )}
    </span>
  );
}
