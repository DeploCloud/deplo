import { ChevronRight } from "lucide-react";

import Link from "@/components/ui/link";
import { TeamAvatar } from "@/components/shared/user-avatar";

export type TeamLink = {
  id: string;
  name: string;
  slug: string;
  avatarUrl: string | null;
};

/** The teams a member can go to instead, one row each. */
export function TeamLinks({ teams }: { teams: TeamLink[] }) {
  return (
    <ul className="w-full divide-y divide-border border-y border-border">
      {teams.map((team) => (
        <li key={team.id}>
          <Link
            href={`/${team.slug}`}
            className="flex items-center gap-3 px-1 py-3 text-sm font-medium transition-colors hover:bg-accent"
          >
            <TeamAvatar name={team.name} avatarUrl={team.avatarUrl} />
            <span className="min-w-0 flex-1 truncate text-start">
              {team.name}
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
