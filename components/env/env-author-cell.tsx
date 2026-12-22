import { useTranslations } from "next-intl";
import { Puzzle } from "lucide-react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { SimpleTooltip } from "@/components/ui/tooltip";
import type { VarAuthor } from "@/lib/types/identity";

export function EnvAuthorCell({ author }: { author: VarAuthor | null }) {
  const t = useTranslations("monitoring.activity");
  if (!author) {
    return <span className="text-xs text-muted-foreground">-</span>;
  }
  const name = author.name.trim();
  const extension = author.extension;
  if (extension && author.id === `ext:${extension}`)
    return (
      <span className="flex w-fit items-center gap-2">
        <Puzzle aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate text-xs">{name}</span>
      </span>
    );
  const person = name ? `${name} (@${author.username})` : `@${author.username}`;
  return (
    <SimpleTooltip
      content={extension ? `${person} ${t("via")} ${extension}` : person}
    >
      <span className="flex w-fit items-center gap-2">
        <UserAvatar
          name={author.name}
          username={author.username}
          avatarUrl={author.avatarUrl}
          size="sm"
        />
        <span className="truncate text-xs">@{author.username}</span>
      </span>
    </SimpleTooltip>
  );
}
