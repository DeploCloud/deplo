import { useTranslations } from "next-intl";
import { Activity, Braces, Logs, SquareTerminal } from "lucide-react";
import Link from "@/components/ui/link";
import { type ShortcutKey } from "./deployment-details";

export const SHORTCUTS = [
  { key: "logs", Icon: Logs },
  { key: "monitoring", Icon: Activity },
  { key: "console", Icon: SquareTerminal },
  { key: "environment", Icon: Braces },
] as const;

export function DeploymentShortcuts({
  slug,
  show,
}: {
  slug: string;
  show: Record<ShortcutKey, boolean>;
}) {
  const t = useTranslations("deployments.shortcuts");
  const items = SHORTCUTS.filter((s) => show[s.key]);
  if (items.length === 0) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
      {items.map((s) => (
        <Link
          key={s.key}
          href={`/apps/${slug}/${s.key}`}
          className="group flex items-start gap-3 rounded-xl border border-border bg-card px-4 py-3.5 hover:bg-surface"
        >
          <s.Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
          <span className="min-w-0">
            <span className="block text-sm font-medium">
              {t(`${s.key}.title`)}
            </span>
            <span className="mt-1 block truncate text-xs text-muted-foreground">
              {t(`${s.key}.line`)}
            </span>
          </span>
        </Link>
      ))}
    </div>
  );
}
