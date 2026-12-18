"use client";

import * as React from "react";

import { Users } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { initialsFallbackUrl } from "@/lib/apps/avatar-shared";
import { cn } from "@/lib/utils";

const SIZE = {
  xs: "size-4 text-[8px]",
  sm: "size-5 text-[9px]",
  md: "size-6 text-[10px]",
  lg: "size-8 text-xs",
  xl: "size-10 text-sm",
  "2xl": "size-12 text-base",
  "3xl": "size-16 text-lg",
  "4xl": "size-20 text-xl",
} as const;

export type AvatarSize = keyof typeof SIZE;

export function avatarInitials(
  ...parts: (string | null | undefined)[]
): string {
  for (const part of parts) {
    const value = part?.trim();
    if (!value) continue;
    const base = value.includes("@") ? value.split("@")[0]! : value;
    const letters = base.replace(/^@/, "").trim();
    if (letters) return letters.slice(0, 2).toUpperCase();
  }
  return "";
}

function Mark({
  src,
  size,
  className,
}: {
  src: string;
  size: AvatarSize;
  className?: string;
}) {
  return (
    <Avatar className={cn(SIZE[size], className)}>
      <AvatarImage src={src} alt="" referrerPolicy="no-referrer" />
      <AvatarFallback className="bg-muted" />
    </Avatar>
  );
}

export function UserAvatar({
  name,
  username,
  avatarUrl,
  size = "lg",
  className,
}: {
  name?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  size?: AvatarSize;
  className?: string;
}) {
  return (
    <Mark
      src={avatarUrl || initialsFallbackUrl(name, username)}
      size={size}
      className={className}
    />
  );
}

export function TeamAvatar({
  name,
  avatarUrl,
  size = "md",
  className,
}: {
  name: string;
  avatarUrl?: string | null;
  size?: AvatarSize;
  className?: string;
}) {
  return (
    <Mark
      src={avatarUrl || initialsFallbackUrl(name)}
      size={size}
      className={className}
    />
  );
}

export function TeamAvatarStack({
  teams,
  max = 3,
  size = "md",
  className = "border-card",
}: {
  teams: { id: string; name: string; avatarUrl?: string | null }[];
  max?: number;
  size?: AvatarSize;
  /** Border colour: the surface the stack sits on, so each avatar cuts the next. */
  className?: string;
}) {
  const rest = teams.length - max;
  return (
    <span className="flex -space-x-1.5">
      {teams.slice(0, max).map((team) => (
        <TeamAvatar
          key={team.id}
          name={team.name}
          avatarUrl={team.avatarUrl}
          size={size}
          className={cn("border-2", className)}
        />
      ))}
      {rest > 0 && (
        <span
          className={cn(
            "relative grid place-items-center rounded-full border-2 bg-[color-mix(in_srgb,var(--foreground)_12%,var(--secondary))] font-medium text-foreground tabular-nums",
            SIZE[size],
            className,
          )}
        >
          +{rest}
        </span>
      )}
    </span>
  );
}

export function TeamPlaceholder({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "grid aspect-square place-items-center rounded-full bg-muted text-muted-foreground",
        className,
      )}
    >
      <Users className="size-1/2" />
    </span>
  );
}
