import { Puzzle } from "lucide-react";
import { GitAccount } from "@/components/shared/git-account";
import { UserAvatar, type AvatarSize } from "@/components/shared/user-avatar";
import { cn } from "@/lib/utils";

export function DeploymentCreator({
  creator,
  creatorUser,
  creatorProvider,
  creatorUrl,
  size = "sm",
  className,
}: {
  creator: string;
  creatorUser?: {
    name: string;
    username: string;
    avatarColor: string;
    avatarUrl: string | null;
    extension?: string | null;
  } | null;
  creatorProvider?: string | null;
  creatorUrl?: string | null;
  size?: AvatarSize;
  className?: string;
}) {
  if (creatorProvider)
    return (
      <GitAccount
        login={creator}
        provider={creatorProvider}
        url={creatorUrl}
        size={size}
        className={className}
      />
    );
  // An extension alone is the creator: no face to show, so it wears the mark Activity gives it.
  if (creatorUser?.extension && creatorUser.extension === creator)
    return (
      <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
        <Puzzle aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{creator}</span>
      </span>
    );
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <UserAvatar
        name={creatorUser?.name ?? creator}
        username={creatorUser?.username}
        avatarUrl={creatorUser?.avatarUrl}
        size={size}
      />
      <span className="truncate">{creator}</span>
    </span>
  );
}
